import { finalizeEvent, getPublicKey } from "nostr-tools";
import { afterEach, describe, expect, it, vi } from "vitest";

const services = vi.hoisted(() => ({
  enqueue: vi.fn(),
  audience: vi.fn(),
  correlationId: "",
}));

vi.mock("~/infra/queue/queue-operations.server", () => ({
  enqueueBroadcastRecipientJob: services.enqueue,
}));
vi.mock("~/features/broadcast/broadcast-recipients.server", () => ({
  readCampaignRecipientSelection: services.audience,
}));
vi.mock("~/features/payments/subscriptions.server", () => ({
  getSubscriptionData: () => ({ currentSubscription: null }),
}));
vi.mock("~/features/payments/entitlements/deployment-mode.server", () => ({
  getEffectivePlanEntitlements: () => ({ canSendBroadcast: true }),
  getEffectiveBroadcastPlanLimits: () => ({
    maxDailyBroadcastRecipients: null,
    maxConcurrentActiveCampaigns: null,
  }),
}));
vi.mock(import("~/infra/outbox/outbox.server"), async (importOriginal) => {
  const outbox = await importOriginal();
  return {
    ...outbox,
    getUnprocessedOutboxEvents: (
      ...[limit, now, options]: Parameters<
        typeof outbox.getUnprocessedOutboxEvents
      >
    ) => {
      if (!services.correlationId) throw new Error("Missing test outbox scope");
      return outbox.getUnprocessedOutboxEvents(limit, now, {
        ...options,
        correlationId: services.correlationId,
      });
    },
  };
});

import { finalizeBroadcastCampaign } from "~/features/broadcast/broadcast-campaign-actions.server";
import { processOutboxEvents } from "~/infra/outbox/outbox-worker.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

const testUrl = explicitTestDatabaseUrl(process.env);

describe.skipIf(!testUrl || process.env["SKIP_DATABASE_TESTS"] === "true")(
  "broadcast dispatch transaction",
  () => {
    const userIds: string[] = [];
    const jobKeys: string[] = [];

    async function draft(count: number) {
      const secret = new Uint8Array(32).fill(42);
      const sender = getPublicKey(secret);
      const user = await prisma.user.create({
        data: { npub: `broadcast-fixture-${crypto.randomUUID()}` },
      });
      userIds.push(user.id);
      const pubkeys = Array.from({ length: count }, (_, n) =>
        (n + 1).toString(16).padStart(64, "0")
      );
      const campaign = await prisma.broadcastCampaign.create({
        data: {
          userId: user.id,
          name: "Offline transaction fixture",
          messageBody: "Hello everyone, here is a fixture for verification.",
          status: "AWAITING_SIGNATURE",
          audienceType: "CUSTOM",
          totalRecipients: count,
          recipients: {
            createMany: {
              data: pubkeys.map((recipientPubkey) => ({ recipientPubkey })),
            },
          },
        },
        include: { recipients: true },
      });
      const key = `broadcast-dispatch-${campaign.id}`;
      jobKeys.push(key);
      services.audience.mockResolvedValue({ included: pubkeys });
      const recipients = campaign.recipients.map(({ id, recipientPubkey }) => ({
        recipientId: id,
        signedEvent: {
          ...finalizeEvent(
            {
              kind: 4,
              content: "synthetic signed recipient fixture",
              tags: [["p", recipientPubkey]],
              created_at: 1700000000,
            },
            secret
          ),
        },
      }));
      return {
        campaign,
        key,
        finalize: () =>
          finalizeBroadcastCampaign(user.id, sender, {
            campaignId: campaign.id,
            recipients,
          }),
      };
    }

    afterEach(async () => {
      services.audience.mockReset();
      services.enqueue.mockReset();
      services.correlationId = "";
      await prisma.outboxEvent.deleteMany({
        where: { idempotencyKey: { in: jobKeys.splice(0) } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: userIds.splice(0) } },
      });
    });

    it("rolls back signed recipients and campaign state if the dispatch request cannot commit", async () => {
      const { campaign, key, finalize } = await draft(2);
      await prisma.outboxEvent.create({
        data: {
          eventType: "BROADCAST_DISPATCH_REQUESTED",
          aggregateType: "BroadcastCampaign",
          aggregateId: campaign.id,
          idempotencyKey: key,
          payload: {},
        },
      });
      await expect(finalize()).rejects.toMatchObject({ code: "P2002" });
      const row = await prisma.broadcastCampaign.findUniqueOrThrow({
        where: { id: campaign.id },
        include: { recipients: true, eventLogs: true },
      });
      expect(row.status).toBe("AWAITING_SIGNATURE");
      expect(row.eventLogs).toEqual([]);
      expect(row.recipients).toHaveLength(2);
      for (const recipient of row.recipients) {
        expect(recipient).toMatchObject({
          status: "PENDING",
          signedEvent: null,
        });
      }
      expect(services.enqueue).not.toHaveBeenCalled();
    });

    it("commits once under concurrent explicit finalization and resumes delivery after a queue failure", async () => {
      const { campaign, key, finalize } = await draft(21);
      const outcomes = await Promise.allSettled([finalize(), finalize()]);
      expect(
        outcomes.filter(({ status }) => status === "fulfilled")
      ).toHaveLength(1);
      expect(services.enqueue).not.toHaveBeenCalled();
      expect(
        await prisma.outboxEvent.count({ where: { idempotencyKey: key } })
      ).toBe(1);
      const where = { idempotencyKey: key };
      services.correlationId = key;
      await prisma.outboxEvent.update({
        where,
        data: { correlationId: key },
      });
      services.enqueue
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("synthetic queue outage"));
      await expect(processOutboxEvents()).resolves.toEqual({
        processed: 0,
        errors: 1,
      });
      const failed = await prisma.outboxEvent.findUniqueOrThrow({ where });
      expect(failed).toMatchObject({
        attempts: 1,
        processingLockId: null,
        lastError: "OUTBOX_RETRYABLE_FAILURE",
        processedAt: null,
      });
      expect(failed.nextAttemptAt).toBeInstanceOf(Date);
      expect(
        await prisma.broadcastRecipient.count({
          where: { campaignId: campaign.id, status: "QUEUED" },
        })
      ).toBe(1);

      await prisma.outboxEvent.update({
        where,
        data: { nextAttemptAt: new Date(0) },
      });
      await expect(processOutboxEvents()).resolves.toEqual({
        processed: 0,
        errors: 0,
      });
      const deferred = await prisma.outboxEvent.findUniqueOrThrow({ where });
      expect(deferred).toMatchObject({
        attempts: 1,
        processingLockId: null,
        processedAt: null,
      });
      expect(deferred.nextAttemptAt).toBeInstanceOf(Date);

      await prisma.outboxEvent.update({
        where,
        data: { nextAttemptAt: new Date(0) },
      });
      await expect(processOutboxEvents()).resolves.toEqual({
        processed: 1,
        errors: 0,
      });
      const dispatched = await prisma.outboxEvent.findUniqueOrThrow({ where });
      expect(dispatched).toMatchObject({
        processingLockId: null,
        nextAttemptAt: null,
      });
      expect(dispatched.processedAt).toBeInstanceOf(Date);
      expect(
        await prisma.broadcastRecipient.count({
          where: { campaignId: campaign.id, status: "QUEUED" },
        })
      ).toBe(21);
      expect(services.enqueue).toHaveBeenCalledTimes(22);
    });

    it("stages the existing 500-recipient request limit with one dispatch row", async () => {
      const { campaign, key, finalize } = await draft(500);
      await expect(finalize()).resolves.toEqual({ enqueued: 500 });
      expect(
        await prisma.broadcastRecipient.count({
          where: { campaignId: campaign.id, status: "READY" },
        })
      ).toBe(500);
      expect(
        await prisma.outboxEvent.count({ where: { idempotencyKey: key } })
      ).toBe(1);
      expect(services.enqueue).not.toHaveBeenCalled();
    });
  }
);
