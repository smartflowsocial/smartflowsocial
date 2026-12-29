/**
 * Post state machine data (transitions, current state). Prisma confined here.
 */

import {
  createOutboxEventInTransaction,
  POST_RETENTION_JOB,
} from "~/infra/outbox/outbox.server";
import { prisma } from "~/lib/prisma.server";

import { queuePostReferenceCustody } from "./post-reference-custody.server";

export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export function runTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn);
}

export async function findPostCurrentState(postId: string, userId: string) {
  const post = await prisma.post.findUnique({
    where: { id: postId, userId },
    select: { currentState: true },
  });
  return post?.currentState ?? null;
}

export function creatorPublicationRetentionConfigured(): boolean {
  return Boolean(
    process.env["NOSTRMASH_CREATOR_CUSTODY_DATABASE_URL"] ||
    process.env["NOSTRMASH_CREATOR_CUSTODY_GENERATION"] ||
    process.env["NOSTRMASH_CREATOR_CUSTODY_DIGEST"]
  );
}

export async function updatePostInTx(
  tx: Tx,
  postId: string,
  userId: string,
  data: Parameters<typeof prisma.post.update>[0]["data"],
  expected?: {
    currentState?: string;
    publishAttemptId?: string;
    publishingLockId?: string | null;
  }
) {
  const updated = await tx.post.update({
    where: { id: postId, userId, ...expected },
    data,
  });
  if (updated.currentState !== "PUBLISHING")
    await queuePostReferenceCustody(tx, updated);
  if (
    updated.currentState === "PUBLISHED" &&
    updated.nostrEventId &&
    creatorPublicationRetentionConfigured()
  ) {
    const publication = await tx.analyticsQueuePublication.findUnique({
      where: { userId_eventId: { userId, eventId: updated.nostrEventId } },
      select: { eventId: true, kind: true },
    });
    if (publication?.kind === 1) {
      await tx.outboxEvent.createMany({
        skipDuplicates: true,
        data: {
          eventType: POST_RETENTION_JOB,
          aggregateId: postId,
          aggregateType: "Post",
          payload: { userId, scope: "creator", eventId: publication.eventId },
          idempotencyKey:
            "creator-retention:" + userId + ":" + publication.eventId,
        },
      });
    }
  }
  if (data.currentState === "PUBLISHED" && updated.publishedAt) {
    await createOutboxEventInTransaction(tx, "POST_PUBLISHED", postId, "Post", {
      postId,
      userId,
    });
  }
  return updated;
}

export async function createPostStateTransitionInTx(
  tx: Tx,
  postId: string,
  fromState: string,
  toState: string,
  reason: string
) {
  return tx.postStateTransition.create({
    data: { postId, fromState, toState, reason },
  });
}

export async function findPostStateTransitions(postId: string) {
  return prisma.postStateTransition.findMany({
    where: { postId },
    orderBy: { createdAt: "desc" },
  });
}
