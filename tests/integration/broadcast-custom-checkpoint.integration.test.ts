import { finalizeEvent, getPublicKey } from "nostr-tools";
import { afterEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock(import("~/lib/env.server"), async (importOriginal) => {
  const { env } = await importOriginal();
  return {
    env: {
      ...env,
      NOSTRMASH_RELATIONSHIP_WITNESS_TOKEN: "checkpoint-test-token",
    },
  };
});
vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: transport.request,
}));
vi.mock("~/features/payments/subscriptions.server", () => ({
  getSubscriptionData: () => ({ currentSubscription: null }),
}));
vi.mock("~/features/payments/entitlements/deployment-mode.server", () => ({
  getEffectivePlanEntitlements: () => ({ canSendBroadcast: true }),
  getEffectiveBroadcastPlanLimits: () => ({
    maxDailyBroadcastRecipients: null,
    maxConcurrentActiveCampaigns: null,
    maxRecipientsPerCampaign: 500,
  }),
}));

import { finalizeBroadcastCampaign } from "~/features/broadcast/broadcast-campaign-actions.server";
import { resolveRecipientsForCampaign } from "~/features/broadcast/broadcast-recipients.server";
import type { FollowWitness } from "~/features/nostr/relationship-evidence.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

const testUrl = explicitTestDatabaseUrl(process.env);
const testAsOf = "2026-07-01T14:00:00.000Z";

function hexKey(n: number) {
  return n.toString(16).padStart(64, "0");
}

describe.skipIf(!testUrl || process.env["SKIP_DATABASE_TESTS"] === "true")(
  "durable CUSTOM broadcast eligibility",
  () => {
    const userIds: string[] = [];
    const jobKeys: string[] = [];

    afterEach(async () => {
      transport.request.mockReset();
      await prisma.outboxEvent.deleteMany({
        where: { idempotencyKey: { in: jobKeys.splice(0) } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: userIds.splice(0) } },
      });
    });

    it.each([201, 2000])(
      "resumes one unknown author across %i verified candidates and refuses to send after a winner changes",
      async (count) => {
        const secret = new Uint8Array(32).fill(44);
        const owner = getPublicKey(secret);
        const keys = Array.from({ length: count }, (_, index) =>
          hexKey(index + 1)
        );
        const first = hexKey(1);
        const second = hexKey(2);
        const user = await prisma.user.create({ data: { npub: owner } });
        userIds.push(user.id);
        const campaign = await prisma.broadcastCampaign.create({
          data: {
            userId: user.id,
            audienceType: "CUSTOM",
            name: "Synthetic durable audience",
            messageBody: "This is a synthetic campaign fixture.",
            customNpubLines: keys,
          },
        });
        const jobKey = `broadcast-dispatch-${campaign.id}`;
        jobKeys.push(jobKey);

        let firstAvailable = false;
        let winnerChanged = false;
        const queried: string[] = [];
        const revalidated: FollowWitness[][] = [];
        transport.request.mockImplementation(
          (path: string, input: { body: string }) => {
            if (path === "/api/v1/relationships/batch") {
              const { pairs } = JSON.parse(input.body) as {
                pairs: Array<
                  Pick<FollowWitness, "follower_pubkey" | "followed_pubkey">
                >;
              };
              const items = pairs.map((pair) => {
                const key = pair.follower_pubkey;
                expect(pair.followed_pubkey).toBe(owner);
                queried.push(key);
                if (key === first && !firstAvailable)
                  return {
                    ...pair,
                    status: "unknown",
                    reason: "accepted_winner_ahead",
                  };
                return {
                  ...pair,
                  status:
                    key === second || (key === first && !winnerChanged)
                      ? "present"
                      : "absent",
                  source_event_id:
                    key === first && winnerChanged ? hexKey(99_999) : key,
                  published_at: 1700000000,
                  first_indexed_at: testAsOf,
                };
              });
              return {
                status: 200,
                body: { coverage: "locally_indexed", as_of: testAsOf, items },
              };
            }
            expect(path).toBe("/api/v1/relationships/witnesses/revalidate");
            const { witnesses } = JSON.parse(input.body) as {
              witnesses: FollowWitness[];
            };
            revalidated.push(witnesses);
            const mismatches = witnesses.flatMap((witness, index) =>
              witness.follower_pubkey === first &&
              witness.source_event_id !==
                (winnerChanged ? hexKey(99_999) : first)
                ? [{ index }]
                : []
            );
            return {
              status: 200,
              body: { as_of: testAsOf, checked: witnesses.length, mismatches },
            };
          }
        );

        const resolve = () =>
          resolveRecipientsForCampaign(user.id, campaign.id);
        const signRecipients = async () => {
          const rows = await prisma.broadcastRecipient.findMany({
            where: { campaignId: campaign.id },
          });
          return rows.map(({ id, recipientPubkey }) => ({
            recipientId: id,
            signedEvent: {
              ...finalizeEvent(
                {
                  kind: 4,
                  created_at: 1700000000,
                  tags: [["p", recipientPubkey]],
                  content: "synthetic signed recipient",
                },
                secret
              ),
            },
          }));
        };
        const finalize = async () =>
          finalizeBroadcastCampaign(user.id, owner, {
            campaignId: campaign.id,
            recipients: await signRecipients(),
          });

        await expect(resolve()).rejects.toThrow(
          `Verified relationship evidence for ${count - 1} of ${count} accounts.`
        );
        expect(queried).toHaveLength(count);
        expect(revalidated).toHaveLength(0);
        expect(
          await prisma.broadcastRecipient.count({
            where: { campaignId: campaign.id },
          })
        ).toBe(0);

        firstAvailable = true;
        queried.length = 0;
        await expect(resolve()).resolves.toMatchObject({ total: 2 });
        expect(queried).toEqual([first]);
        expect(revalidated[0]).toHaveLength(count);

        winnerChanged = true;
        queried.length = 0;
        await expect(finalize()).rejects.toMatchObject({ code: "GRAPH_CACHE" });
        expect(queried).toEqual([]);
        await expect(finalize()).rejects.toMatchObject({
          code: "GRAPH_CACHE",
          message:
            "The locally indexed audience changed. Resolve and review the recipients again before sending.",
        });
        expect(queried).toEqual([first]);
        expect(
          await prisma.outboxEvent.count({ where: { idempotencyKey: jobKey } })
        ).toBe(0);

        await expect(resolve()).resolves.toMatchObject({ total: 1 });
        await expect(finalize()).resolves.toEqual({ enqueued: 1 });
        expect(
          await prisma.outboxEvent.count({ where: { idempotencyKey: jobKey } })
        ).toBe(1);
        await expect(
          prisma.broadcastRecipient.findMany({
            where: { campaignId: campaign.id },
          })
        ).resolves.toEqual([
          expect.objectContaining({ recipientPubkey: second, status: "READY" }),
        ]);
        const log = await prisma.broadcastEventLog.findFirstOrThrow({
          where: { campaignId: campaign.id, eventType: "finalized" },
        });
        expect(log.metadataJson).toEqual({
          count: 1,
          relationshipAsOf: testAsOf,
        });
        await expect(prisma.$queryRaw`
        SELECT "relationshipCheckpoint" FROM "BroadcastCampaign" WHERE id = ${campaign.id}
      `).resolves.toEqual([{ relationshipCheckpoint: null }]);
      }
    );
  }
);
