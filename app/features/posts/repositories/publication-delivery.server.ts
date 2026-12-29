import type { Prisma } from "@prisma/client";
import { z } from "zod";

import type { SignedEvent } from "~/features/nostr/types";
import {
  persistIntendedPublishRelays,
  persistPublishRelayAcks,
} from "~/features/relays/publish-relay-acks.server";
import { createOutboxEventInTransaction } from "~/infra/outbox/outbox.server";
import {
  getNostrPublisher,
  type NostrPublishResult,
  type ObserveRelayResult,
} from "~/infra/publishers/nostr-publisher.server";
import {
  PublicationOutcomePendingError,
  PublicationRejectedError,
} from "~/infra/publishers/publish-outcome";
import type { PublishLease } from "~/infra/publishing/publish-lease.server";
import { isRetryableErrorEnhanced } from "~/lib/error-classification.server";
import { logError } from "~/lib/error-logger.server";
import { prisma, type AppPrismaTransactionClient } from "~/lib/prisma.server";

import {
  createLongFormPostStateTransitionInTx,
  updateLongFormPostInTx,
} from "./longform-data.server";
import {
  createPostStateTransitionInTx,
  updatePostInTx,
} from "./post-state-machine-data.server";

const identitySchema = z.object({
  userId: z.string(),
  article: z.boolean(),
  eventId: z.string().regex(/^[a-f0-9]{64}$/),
  attemptId: z.string(),
});

type PublicationIdentity = z.infer<typeof identitySchema>;
type PublicationTarget = PublicationIdentity & { postId: string };

function relayEvidence(target: PublicationTarget) {
  return {
    userId: target.userId,
    eventId: target.eventId,
    publishAttemptId: target.attemptId,
  };
}

const selectAttempt = {
  currentState: true,
  publishAttemptId: true,
  publishingLockId: true,
  publishingLockExpiresAt: true,
  signedEvent: true,
} as const;

async function readAttempt(
  tx: Pick<AppPrismaTransactionClient, "post" | "longFormPost">,
  input: { postId: string; userId: string; article: boolean }
) {
  const where = { id: input.postId, userId: input.userId };
  return input.article
    ? tx.longFormPost.findUnique({ where, select: selectAttempt })
    : tx.post.findUnique({ where, select: selectAttempt });
}

function eventIdOf(value: Prisma.JsonValue | null): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  return typeof value["id"] === "string" ? value["id"] : undefined;
}

export async function mayFailPublication(input: {
  postId: string;
  userId: string;
  article: boolean;
  lockId?: string | null;
}) {
  const post = await readAttempt(prisma, input);
  if (
    !post ||
    post.currentState === "PUBLISHED" ||
    post.publishingLockId !== (input.lockId ?? null)
  )
    return false;
  if (!post.publishAttemptId) return true;
  const outcomes = await prisma.publishRelayAck.groupBy({
    by: ["status"],
    where: { userId: input.userId, publishAttemptId: post.publishAttemptId },
  });
  return (
    outcomes.length > 0 &&
    outcomes.every((outcome) => outcome.status === "FAILED")
  );
}

async function prepareDelivery(input: {
  postId: string;
  userId: string;
  article: boolean;
  attemptId: string;
  event: SignedEvent;
  nostrEvent?: Prisma.InputJsonValue;
  relays: readonly string[];
  lease: PublishLease;
}) {
  return prisma.$transaction(async (tx) => {
    const row = await readAttempt(tx, input);
    if (
      row?.currentState !== "PUBLISHING" ||
      row.publishingLockId !== input.lease.lockId
    ) {
      throw new PublicationOutcomePendingError();
    }
    const savedEventId = eventIdOf(row.signedEvent);
    if (savedEventId && row.publishAttemptId) {
      const forAttempt = {
        userId: input.userId,
        publishAttemptId: row.publishAttemptId,
      };
      const proofs = await tx.publishRelayAck.groupBy({
        by: ["status", "eventId"],
        where: forAttempt,
      });
      if (proofs.some((proof) => proof.status === "ACCEPTED")) {
        const accepted = proofs.find((proof) => proof.status === "ACCEPTED");
        if (
          savedEventId !== input.event.id ||
          accepted?.eventId !== input.event.id
        ) {
          throw new PublicationOutcomePendingError(true);
        }
        return {
          target: {
            ...input,
            eventId: accepted.eventId,
            attemptId: row.publishAttemptId,
          },
          dispatch: false,
        };
      }
      if (
        !proofs.length ||
        proofs.some((proof) => proof.status !== "FAILED") ||
        (row.publishAttemptId === input.attemptId &&
          proofs.some((proof) => proof.eventId !== input.event.id))
      ) {
        throw new PublicationOutcomePendingError();
      }
    }

    const where = {
      id: input.postId,
      userId: input.userId,
      publishingLockId: input.lease.lockId,
      currentState: "PUBLISHING",
      publishAttemptId: row.publishAttemptId,
    };
    const data = {
      publishAttemptId: input.attemptId,
      signedEvent: input.event as unknown as Prisma.InputJsonValue,
      ...(input.nostrEvent === undefined
        ? {}
        : { nostrEvent: input.nostrEvent }),
    };
    const started = input.article
      ? await tx.longFormPost.updateMany({ where, data })
      : await tx.post.updateMany({ where, data });
    if (started.count !== 1) throw new PublicationOutcomePendingError();

    const identity = {
      userId: input.userId,
      article: input.article,
      eventId: input.event.id,
      attemptId: input.attemptId,
    };
    await persistIntendedPublishRelays(
      {
        ...relayEvidence({ ...identity, postId: input.postId }),
        intendedRelays: input.relays,
      },
      tx
    );
    await createOutboxEventInTransaction(
      tx,
      "FINALIZE_NOSTR_PUBLICATION",
      input.postId,
      input.article ? "LongFormPost" : "Post",
      identity,
      input.lease.expiresAt
    );
    return { target: { ...identity, postId: input.postId }, dispatch: true };
  });
}

// Shared finalization for the live delivery and its outbox recovery. It consumes only
// local evidence for the exact attempt and never calls the publisher or a signer.
async function finalizePublication(target: PublicationTarget) {
  try {
    return await prisma.$transaction(async (tx) => {
      const ack = await tx.publishRelayAck.findFirst({
        where: {
          ...relayEvidence(target),
          status: "ACCEPTED",
          receivedAt: { not: null },
        },
        orderBy: { receivedAt: "asc" },
        select: { receivedAt: true },
      });
      if (!ack?.receivedAt) return false;

      const row = await readAttempt(tx, target);
      if (
        row?.publishAttemptId !== target.attemptId ||
        eventIdOf(row.signedEvent) !== target.eventId
      )
        return false;
      if (row.currentState === "PUBLISHED") return true;
      if (row.currentState !== "PUBLISHING" && row.currentState !== "FAILED")
        return false;

      const expected = {
        currentState: row.currentState,
        publishAttemptId: target.attemptId,
      };
      const data = {
        currentState: "PUBLISHED",
        nostrEventId: target.eventId,
        publishedAt: ack.receivedAt,
        publishingLockId: null,
        publishingLockExpiresAt: null,
      };
      const reason = "Confirmed by a Nostr relay";
      if (target.article) {
        await updateLongFormPostInTx(
          tx,
          target.postId,
          target.userId,
          { ...data, postedAt: ack.receivedAt },
          expected
        );
        await createLongFormPostStateTransitionInTx(
          tx,
          target.postId,
          row.currentState,
          "PUBLISHED",
          reason
        );
      } else {
        await updatePostInTx(tx, target.postId, target.userId, data, expected);
        await createPostStateTransitionInTx(
          tx,
          target.postId,
          row.currentState,
          "PUBLISHED",
          reason
        );
      }
      return true;
    });
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !("code" in error) ||
      error.code !== "P2025"
    )
      throw error;
    const latest = await readAttempt(prisma, target);
    return (
      latest?.currentState === "PUBLISHED" &&
      latest.publishAttemptId === target.attemptId &&
      eventIdOf(latest.signedEvent) === target.eventId
    );
  }
}

export async function recoverPublication(postId: string, rawPayload: unknown) {
  const target = { ...identitySchema.parse(rawPayload), postId };
  if (await finalizePublication(target)) return;
  const row = await readAttempt(prisma, target);
  if (
    !row ||
    (row.currentState !== "PUBLISHING" && row.currentState !== "FAILED") ||
    row.publishAttemptId !== target.attemptId
  )
    return;

  const observations = await prisma.publishRelayAck.findMany({
    where: relayEvidence(target),
    select: { relayUrl: true, status: true },
    orderBy: { createdAt: "asc" },
    take: 32,
  });
  const publisher = getNostrPublisher();
  const recovered = [];
  for (const { relayUrl } of observations) {
    const receivedAt = await publisher.confirmedAt?.(target.eventId, relayUrl);
    if (receivedAt) recovered.push({ relay: relayUrl, ok: true, receivedAt });
  }
  if (recovered.length) {
    await persistPublishRelayAcks({
      ...relayEvidence(target),
      results: recovered,
    });
    if (await finalizePublication(target)) return;
  }
  if (row.currentState === "FAILED") return;
  throw new PublicationOutcomePendingError();
}

export async function deliverPublication(
  input: Parameters<typeof prepareDelivery>[0],
  dispatch: (observe: ObserveRelayResult) => Promise<NostrPublishResult>
): Promise<string> {
  const prepared = await prepareDelivery(input);
  const target = prepared.target;
  let accepted = !prepared.dispatch;
  let result: NostrPublishResult | undefined;
  try {
    if (prepared.dispatch) {
      result = await dispatch(async (observation) => {
        accepted ||= observation.ok;
        try {
          await persistPublishRelayAcks({
            ...relayEvidence(target),
            results: [observation],
          });
        } catch (error) {
          logError(error instanceof Error ? error : new Error(String(error)), {
            message: "Could not persist immediate relay observation",
            postId: input.postId,
            publishAttemptId: target.attemptId,
          });
        }
      });
      accepted ||= result.results.some((relay) => relay.ok);
      await persistPublishRelayAcks({
        ...relayEvidence(target),
        results: result.results,
      });
    }
    if (accepted && (await finalizePublication(target)))
      return target.attemptId;
  } catch (error) {
    logError(error instanceof Error ? error : new Error(String(error)), {
      message: "Publication requires delivery reconciliation",
      postId: target.postId,
      publishAttemptId: target.attemptId,
    });
    throw new PublicationOutcomePendingError(accepted);
  }

  if (
    accepted ||
    !result?.results.length ||
    result.results.some(
      (relay) =>
        relay.uncertain ||
        /timeout|timed out|closed before acknowledgment/i.test(
          relay.error ?? ""
        )
    ) ||
    input.relays.some(
      (relay) => !result.results.some((outcome) => outcome.relay === relay)
    )
  ) {
    throw new PublicationOutcomePendingError(accepted);
  }
  throw new PublicationRejectedError(
    result.results.some(
      (relay) => relay.error && isRetryableErrorEnhanced(new Error(relay.error))
    )
  );
}
