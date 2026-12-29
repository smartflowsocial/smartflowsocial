import { createConnection, createServer, type Socket } from "node:net";

import { finalizeEvent, generateSecretKey } from "nostr-tools";
import { afterEach, describe, expect, it, vi } from "vitest";

import { startScriptedRelay } from "../utils/scripted-relay";

import { runScheduledPostJob } from "~/features/posts/queue-handlers/post-job.server";
import {
  deliverPublication,
  recoverPublication,
  type deliverPublication as DeliverPublicationType,
} from "~/features/posts/repositories/publication-delivery.server";
import { PostStateMachine } from "~/features/posts/state-machine/post-state-machine.server";
import { processOutboxEvents } from "~/infra/outbox/outbox-worker.server";
import { InternalNostrPublisher } from "~/infra/publishers/internal-nostr-publisher.server";
import {
  resetNostrPublisherForTests,
  setNostrPublisher,
} from "~/infra/publishers/nostr-publisher.server";
import { PublicationOutcomePendingError } from "~/infra/publishers/publish-outcome";
import { createMemoryPublishLedger } from "~/infra/publishers/publisher-ledger";
import { acquirePostPublishLease } from "~/infra/publishing/publish-lease.server";
import { prisma } from "~/lib/prisma.server";

vi.mock("~/infra/notifications/push-notification.server", () => ({
  sendPublishFailureNotification: vi.fn(),
  sendPublishSuccessNotification: vi.fn(),
}));

const testDb = process.env["TEST_DATABASE_URL"];
const disabled = !testDb || process.env["SKIP_DATABASE_TESTS"] === "true";

function note() {
  return finalizeEvent(
    {
      kind: 1,
      content: "isolated publication test",
      tags: [],
      created_at: Math.floor(Date.now() / 1000),
    },
    generateSecretKey()
  );
}

async function makePost(relays: string[], currentState = "PUBLISHING") {
  const event = note();
  const user = await prisma.user.create({
    data: {
      npub: event.pubkey,
      isEnabled: true,
      publishRelaySource: "app",
      userRelays: relays,
    },
  });
  const post = await prisma.post.create({
    data: {
      userId: user.id,
      signedEvent: event,
      currentState,
      postType: "TEXT",
      scheduledAtUtc: new Date(Date.now() - 10_000),
      signingState: "signed",
    },
  });
  return { event, post, user };
}

async function cleanPost(id: string, userId: string) {
  await prisma.outboxEvent.deleteMany({ where: { aggregateId: id } });
  await prisma.analyticsQueuePublication.deleteMany({ where: { userId } });
  await prisma.publishedPostRead.deleteMany({ where: { postId: id } });
  await prisma.user.delete({ where: { id: userId } });
}

async function custodyFixture(url: URL) {
  const upstreamPort = Number(url.port || "5432");
  let online = false;
  const sockets = new Set<Socket>();
  const server = createServer((client) => {
    sockets.add(client);
    client.once("close", () => sockets.delete(client));
    if (!online) {
      client.destroy();
      return;
    }
    const upstream = createConnection({
      host: url.hostname,
      port: upstreamPort,
    });
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
    client.on("close", () => upstream.destroy());
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test proxy address");
  url.port = String(address.port);
  return {
    url: url.toString(),
    restore() {
      online = true;
    },
    close() {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    },
  };
}

afterEach(() => {
  resetNostrPublisherForTests();
  vi.unstubAllEnvs();
});

describe.skipIf(disabled)("publication and optional retention", () => {
  it.runIf(process.env["VERIFY_QUEUE_CUSTODY_TRIGGER"] === "true")(
    "publishes to a test relay during a custody outage and recovers retention without retransmission",
    async () => {
      const relay = await startScriptedRelay();
      const proxy = await custodyFixture(new URL(testDb!));
      const { user, post, event } = await makePost([relay.url], "SCHEDULED");
      vi.stubEnv("NOSTRMASH_CREATOR_CUSTODY_DATABASE_URL", proxy.url);
      vi.stubEnv("NOSTRMASH_CREATOR_CUSTODY_GENERATION", "1");
      vi.stubEnv("NOSTRMASH_CREATOR_CUSTODY_DIGEST", "d".repeat(64));
      setNostrPublisher(
        new InternalNostrPublisher({
          allowPrivateRelays: true,
          ledger: createMemoryPublishLedger(),
        })
      );

      try {
        await prisma.$executeRaw`CREATE SCHEMA lifecycle_expiry`;
        await prisma.$executeRaw`CREATE TABLE lifecycle_expiry.test_receipt (event_id text PRIMARY KEY)`;
        await prisma.$executeRaw`CREATE FUNCTION lifecycle_expiry.reserve_producer_reference(text,text,bytea,text)
        RETURNS bigint LANGUAGE sql AS $$
          INSERT INTO lifecycle_expiry.test_receipt VALUES ($4) ON CONFLICT(event_id) DO NOTHING;
          SELECT 1::bigint;
        $$`;
        const job = {
          id: "resilience",
          attemptsMade: 0,
          data: { postId: post.id, userId: user.id, signedEvent: event },
        };
        const result = await runScheduledPostJob({
          job: job as never,
          startTime: Date.now(),
          ctx: { lease: null },
        });
        expect(result.success).toBe(true);
        expect(relay.attempts).toBe(1);

        const published = await prisma.post.findUniqueOrThrow({
          where: { id: post.id },
        });
        const ack = await prisma.publishRelayAck.findFirstOrThrow({
          where: { eventId: event.id, status: "ACCEPTED" },
        });
        expect(published).toMatchObject({
          currentState: "PUBLISHED",
          nostrEventId: event.id,
          publishedAt: ack.receivedAt,
          publishAttemptId: ack.publishAttemptId,
        });
        await processOutboxEvents(true);

        const pending = await prisma.outboxEvent.findFirstOrThrow({
          where: {
            aggregateId: post.id,
            eventType: "NOSTRMASH_POST_RETENTION",
          },
        });
        expect(pending).toMatchObject({ processedAt: null, attempts: 1 });
        expect(pending.nextAttemptAt?.getTime()).toBeGreaterThan(Date.now());
        const notifications =
          await import("~/infra/notifications/push-notification.server");
        expect(
          notifications.sendPublishFailureNotification
        ).not.toHaveBeenCalled();

        proxy.restore();
        await prisma.outboxEvent.update({
          where: { id: pending.id },
          data: { nextAttemptAt: new Date(0) },
        });
        await processOutboxEvents(true);
        expect(
          await prisma.outboxEvent.findUnique({ where: { id: pending.id } })
        ).toMatchObject({
          processedAt: expect.any(Date) as unknown,
        });
        expect(
          await prisma.$queryRaw`SELECT event_id FROM lifecycle_expiry.test_receipt`
        ).toEqual([{ event_id: event.id }]);
        expect(
          await prisma.post.findUnique({ where: { id: post.id } })
        ).toMatchObject({
          publishedAt: ack.receivedAt,
          nostrEventId: event.id,
          publishAttemptId: ack.publishAttemptId,
        });
        expect(relay.attempts).toBe(1);
      } finally {
        await cleanPost(post.id, user.id);
        await prisma.$executeRaw`DROP SCHEMA IF EXISTS lifecycle_expiry CASCADE`;
        await Promise.all([proxy.close(), relay.close()]);
      }
    }
  );

  it("recovers a stored acknowledgment after interruption without invoking dispatch again", async () => {
    const relay = "wss://relay.example";
    const { event, post, user } = await makePost([relay]);
    try {
      const lease = (await acquirePostPublishLease({
        userId: user.id,
        postId: post.id,
      }))!;
      const receivedAt = new Date();
      const dispatch = vi.fn<Parameters<typeof DeliverPublicationType>[1]>(
        async (observe) => {
          await observe({ relay, ok: true, receivedAt });
          throw new Error("worker interrupted");
        }
      );
      const input = {
        postId: post.id,
        userId: user.id,
        event,
        article: false,
        attemptId: "attempt-" + post.id,
        relays: [relay],
        lease,
      };
      await expect(deliverPublication(input, dispatch)).rejects.toMatchObject({
        accepted: true,
      });
      const row = await prisma.outboxEvent.findFirstOrThrow({
        where: {
          aggregateId: post.id,
          eventType: "FINALIZE_NOSTR_PUBLICATION",
        },
      });
      await Promise.all([
        recoverPublication(post.id, row.payload),
        recoverPublication(post.id, row.payload),
      ]);
      expect(
        await prisma.post.findUnique({ where: { id: post.id } })
      ).toMatchObject({
        currentState: "PUBLISHED",
        publishedAt: receivedAt,
        publishAttemptId: input.attemptId,
        nostrEventId: event.id,
      });
      expect(
        await prisma.postStateTransition.count({
          where: { postId: post.id, toState: "PUBLISHED" },
        })
      ).toBe(1);
      expect(dispatch).toHaveBeenCalledOnce();
    } finally {
      await cleanPost(post.id, user.id);
    }
  });

  it("publishes after partial acceptance and preserves each relay outcome", async () => {
    const accepted = "wss://accepted.example";
    const timedOut = "wss://timeout.example";
    const rejected = "wss://rejected.example";
    const relays = [accepted, timedOut, rejected];
    const { event, post, user } = await makePost(relays);
    const identity = { postId: post.id, userId: user.id };
    try {
      const lease = (await acquirePostPublishLease(identity))!;
      const receivedAt = new Date();
      const attemptId = "partial-" + post.id;
      await expect(
        deliverPublication(
          {
            ...identity,
            event,
            article: false,
            attemptId,
            relays,
            lease,
          },
          async (observe) => {
            await observe({ relay: accepted, ok: true, receivedAt });
            return {
              results: [
                {
                  relay: accepted,
                  ok: true,
                  receivedAt: new Date(receivedAt.getTime() + 1_000),
                },
                { relay: timedOut, ok: false, uncertain: true },
                { relay: rejected, ok: false },
              ],
            };
          }
        )
      ).resolves.toBe(attemptId);
      expect(
        await prisma.post.findUnique({ where: { id: post.id } })
      ).toMatchObject({
        currentState: "PUBLISHED",
        publishedAt: receivedAt,
        nostrEventId: event.id,
      });
      expect(
        await prisma.publishRelayAck.findMany({
          where: { publishAttemptId: attemptId },
          orderBy: { relayUrl: "asc" },
          select: { relayUrl: true, status: true, receivedAt: true },
        })
      ).toEqual([
        { relayUrl: accepted, status: "ACCEPTED", receivedAt },
        { relayUrl: rejected, status: "FAILED", receivedAt: null },
        { relayUrl: timedOut, status: "TIMEOUT", receivedAt: null },
      ]);
    } finally {
      await cleanPost(post.id, user.id);
    }
  });

  it("fences an expired worker and a failure from before a lease was acquired", async () => {
    const relay = "wss://relay.example";
    const { event, post, user } = await makePost([relay]);
    const identity = { postId: post.id, userId: user.id };
    try {
      const stale = (await acquirePostPublishLease({
        ...identity,
        now: new Date(Date.now() - 60_000),
      }))!;
      const current = (await acquirePostPublishLease(identity))!;
      const dispatch = vi.fn();
      await expect(
        deliverPublication(
          {
            ...identity,
            event,
            article: false,
            attemptId: "stale-attempt",
            relays: [relay],
            lease: stale,
          },
          dispatch
        )
      ).rejects.toBeInstanceOf(PublicationOutcomePendingError);
      await expect(
        new PostStateMachine().transition(
          post.id,
          user.id,
          "FAILED",
          "stale failure",
          { publishLockId: null }
        )
      ).rejects.toThrow();
      expect(dispatch).not.toHaveBeenCalled();
      expect(
        await prisma.post.findUnique({ where: { id: post.id } })
      ).toMatchObject({
        currentState: "PUBLISHING",
        publishingLockId: current.lockId,
        publishAttemptId: null,
      });
    } finally {
      await cleanPost(post.id, user.id);
    }
  });

  it("keeps an ambiguous result recoverable and fences duplicate attempts", async () => {
    const relay = "wss://relay.example";
    const { event, post, user } = await makePost([relay]);
    try {
      const lease = (await acquirePostPublishLease({
        userId: user.id,
        postId: post.id,
      }))!;
      const input = {
        postId: post.id,
        userId: user.id,
        event,
        article: false,
        attemptId: "attempt-" + post.id,
        relays: [relay],
        lease,
      };
      const dispatch = vi.fn().mockResolvedValue({
        results: [{ relay, ok: false, uncertain: true }],
      });
      await expect(deliverPublication(input, dispatch)).rejects.toBeInstanceOf(
        PublicationOutcomePendingError
      );
      await expect(deliverPublication(input, dispatch)).rejects.toBeInstanceOf(
        PublicationOutcomePendingError
      );
      const row = await prisma.outboxEvent.findFirstOrThrow({
        where: {
          aggregateId: post.id,
          eventType: "FINALIZE_NOSTR_PUBLICATION",
        },
      });
      setNostrPublisher({
        publish: dispatch,
        confirmedAt: async () => undefined,
      });
      await expect(
        recoverPublication(post.id, row.payload)
      ).rejects.toBeInstanceOf(PublicationOutcomePendingError);
      expect(
        await prisma.post.findUnique({ where: { id: post.id } })
      ).toMatchObject({ currentState: "PUBLISHING", publishedAt: null });

      const receivedAt = new Date();
      setNostrPublisher({
        publish: dispatch,
        confirmedAt: async (id, url) =>
          id === event.id && url === relay ? receivedAt : undefined,
      });
      await recoverPublication(post.id, row.payload);
      expect(
        await prisma.post.findUnique({ where: { id: post.id } })
      ).toMatchObject({ currentState: "PUBLISHED", publishedAt: receivedAt });
      expect(dispatch).toHaveBeenCalledOnce();
    } finally {
      await cleanPost(post.id, user.id);
    }
  });
});
