import { afterEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: transport.request,
}));
vi.mock(import("~/lib/env.server"), async (original) => ({
  env: {
    ...(await original()).env,
    NOSTRMASH_RELATIONSHIP_WITNESS_TOKEN: "local-mutual-fixture",
  },
}));

import { cancelBroadcastCampaign } from "~/features/broadcast/broadcast-campaign-actions.server";
import { verifyMutualBroadcastAudience } from "~/features/broadcast/broadcast-mutual-checkpoint.server";
import { resolveAudiencePubkeys } from "~/features/broadcast/broadcast-resolve.server";
import type { FollowWitness } from "~/features/nostr/relationship-evidence.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

const key = (n: number) => n.toString(16).padStart(64, "0");
const owner = key(999_999);
const firstOwnerEvent = key(1_000_000);
const asOf = "2026-07-01T14:00:00.000Z";
const testUrl = explicitTestDatabaseUrl(process.env);

describe.skipIf(!testUrl || process.env["SKIP_DATABASE_TESTS"] === "true")(
  "durable mutual broadcast eligibility",
  () => {
    const users: string[] = [];
    afterEach(async () => {
      transport.request.mockReset();
      await prisma.user.deleteMany({ where: { id: { in: users.splice(0) } } });
    });

    async function draft() {
      const user = await prisma.user.create({
        data: { npub: crypto.randomUUID() },
      });
      users.push(user.id);
      return prisma.broadcastCampaign.create({
        data: {
          userId: user.id,
          audienceType: "MUTUALS",
          name: "Synthetic mutual audience",
          messageBody: "Mutual graph fixture",
        },
      });
    }

    it("persists every page, retries only unresolved witnesses, and revalidates the entire local candidate set", async () => {
      const campaign = await draft();
      const keys = Array.from({ length: 1_025 }, (_, i) => key(i + 1));
      const seen: string[] = [];
      const retried: string[] = [];
      let pending = true;
      let changeLast = false;
      let validationCalls = 0;
      function evidence(follower: string) {
        return {
          follower_pubkey: follower,
          followed_pubkey: owner,
          status:
            pending && follower === keys[0]
              ? "unknown"
              : follower === keys[0] || (changeLast && follower === keys.at(-1))
                ? "present"
                : "absent",
          source_event_id:
            changeLast && follower === keys.at(-1) ? key(2_000_000) : follower,
          published_at: 1700000000,
          first_indexed_at: asOf,
        };
      }
      transport.request.mockImplementation(
        (path: string, opt: { body: string; serviceToken?: string }) => {
          const body = JSON.parse(opt.body) as {
            owner_pubkey?: string;
            owner_event_id?: string;
            after?: string;
            pairs: Array<Pick<FollowWitness, "follower_pubkey">>;
            mutual_owner: { pubkey: string; event_id: string };
            witnesses: FollowWitness[];
          };
          if (path === "/api/v1/relationships/mutual-candidates") {
            expect(opt.serviceToken).toBe("local-mutual-fixture");
            expect(body.owner_pubkey).toBe(owner);
            if (seen.length) expect(body.owner_event_id).toBe(firstOwnerEvent);
            const start = body.after ? keys.indexOf(body.after) + 1 : 0;
            expect(start).toBe(seen.length);
            const selected = keys.slice(start, start + 50);
            seen.push(...selected);
            const exhausted = seen.length === keys.length;
            return {
              status: 200,
              body: {
                owner_event_id: firstOwnerEvent,
                candidates: selected.map(evidence),
                ...(!exhausted ? { next_after: selected.at(-1) } : {}),
                exhausted,
              },
            };
          }
          if (path === "/api/v1/relationships/batch") {
            const items = body.pairs.map(
              ({ follower_pubkey }: { follower_pubkey: string }) => {
                retried.push(follower_pubkey);
                return evidence(follower_pubkey);
              }
            );
            return {
              status: 200,
              body: { as_of: asOf, coverage: "locally_indexed", items },
            };
          }
          expect(path).toBe("/api/v1/relationships/witnesses/revalidate");
          expect(body.mutual_owner).toEqual({
            pubkey: owner,
            event_id: firstOwnerEvent,
          });
          expect(
            body.witnesses.map(
              ({ follower_pubkey }: { follower_pubkey: string }) =>
                follower_pubkey
            )
          ).toEqual(keys);
          validationCalls++;
          const mismatches =
            changeLast &&
            body.witnesses.at(-1)?.source_event_id !== key(2_000_000)
              ? [{ index: keys.length - 1 }]
              : [];
          return {
            status: 200,
            body: { checked: keys.length, as_of: asOf, mismatches },
          };
        }
      );
      for (let evaluated = 200; evaluated < keys.length; evaluated += 200) {
        await expect(
          verifyMutualBroadcastAudience(campaign, owner)
        ).rejects.toMatchObject({
          evaluatedCount: evaluated,
          issue: { reason: "mutual_traversal_pending" },
        });
      }
      await expect(
        verifyMutualBroadcastAudience(campaign, owner)
      ).rejects.toMatchObject({
        unknownCount: 1,
        evaluatedCount: keys.length,
        issue: { reason: "checkpoint_progress" },
      });
      expect(seen).toEqual(keys);
      expect(validationCalls).toBe(0);
      pending = false;
      await expect(
        verifyMutualBroadcastAudience(campaign, owner)
      ).resolves.toMatchObject({
        pubkeys: [keys[0]],
        evaluatedCount: keys.length,
        decision: { asOf },
      });
      expect(retried).toEqual([keys[0]]);
      changeLast = true;
      await expect(
        verifyMutualBroadcastAudience(campaign, owner)
      ).rejects.toMatchObject({
        unknownCount: 1,
        issue: { reason: "checkpoint_progress" },
      });
      await expect(
        verifyMutualBroadcastAudience(campaign, owner)
      ).resolves.toMatchObject({
        pubkeys: [keys[0], keys.at(-1)],
        evaluatedCount: keys.length,
      });
      expect(retried).toEqual([keys[0], keys.at(-1)]);
      expect(
        await prisma.broadcastRecipient.count({
          where: { campaignId: campaign.id },
        })
      ).toBe(0);
      await cancelBroadcastCampaign(campaign.userId, campaign.id);
      const [row] = await prisma.$queryRaw<
        Array<{ checkpoint: unknown }>
      >`SELECT "relationshipCheckpoint" AS checkpoint FROM "BroadcastCampaign" WHERE id = ${campaign.id}`;
      expect(row?.checkpoint).toBe(null);
      await expect(
        verifyMutualBroadcastAudience(campaign, owner)
      ).rejects.toMatchObject({ issue: { reason: "checkpoint_conflict" } });
    });

    it("preserves known empty, clears changed or expired owner evidence, and reports a terminal candidate cap", async () => {
      const campaign = await draft();
      transport.request.mockResolvedValueOnce({
        status: 200,
        body: {
          owner_event_id: firstOwnerEvent,
          candidates: [],
          exhausted: true,
        },
      });
      transport.request.mockResolvedValueOnce({
        status: 200,
        body: { checked: 0, as_of: asOf, mismatches: [] },
      });
      await expect(
        verifyMutualBroadcastAudience(campaign, owner)
      ).resolves.toMatchObject({ pubkeys: [], evaluatedCount: 0 });
      transport.request.mockResolvedValueOnce({
        status: 200,
        body: {
          checked: 0,
          as_of: asOf,
          mismatches: [],
          incomplete_reason: "owner_changed",
        },
      });
      await expect(
        verifyMutualBroadcastAudience(campaign, owner)
      ).rejects.toMatchObject({ issue: { reason: "mutual_owner_changed" } });
      transport.request.mockResolvedValueOnce({
        status: 200,
        body: {
          candidates: [],
          exhausted: false,
          incomplete_reason: "candidate_limit",
        },
      });
      await expect(
        verifyMutualBroadcastAudience(campaign, owner)
      ).rejects.toMatchObject({
        issue: { reason: "candidate_limit", limit: 2000 },
      });
      transport.request.mockResolvedValueOnce({
        status: 200,
        body: {
          owner_event_id: firstOwnerEvent,
          candidates: [],
          exhausted: true,
        },
      });
      transport.request.mockResolvedValueOnce({
        status: 200,
        body: { checked: 0, as_of: asOf, mismatches: [] },
      });
      await verifyMutualBroadcastAudience(campaign, owner);
      await prisma.$executeRaw`UPDATE "BroadcastCampaign" SET "relationshipCheckpoint" = jsonb_set("relationshipCheckpoint", '{expiresAt}', '0') WHERE id = ${campaign.id}`;
      transport.request.mockClear();
      await expect(
        verifyMutualBroadcastAudience(campaign, owner)
      ).rejects.toMatchObject({ issue: { reason: "checkpoint_expired" } });
      expect(transport.request).not.toHaveBeenCalled();
      const [row] = await prisma.$queryRaw<
        Array<{ checkpoint: unknown }>
      >`SELECT "relationshipCheckpoint" AS checkpoint FROM "BroadcastCampaign" WHERE id = ${campaign.id}`;
      expect(row?.checkpoint).toBe(null);
    });

    it("uses only an exhausted verified legacy snapshot when the backend lacks paged mutuals", async () => {
      const campaign = await draft();
      const resolve = () =>
        resolveAudiencePubkeys({
          audienceType: "MUTUALS",
          customLines: [],
          senderPubkeyHex: owner,
          checkMutual: (pubkey) =>
            verifyMutualBroadcastAudience(campaign, pubkey),
        });
      const family = `/api/v1/users/${owner}/mutual-follows?snapshot=true`;
      transport.request.mockResolvedValueOnce({ status: 404 });
      transport.request.mockResolvedValueOnce({
        status: 200,
        body: {
          coverage: "locally_indexed",
          consistency: "snapshot",
          evidence: "verified_relationships",
          complete: false,
          pubkeys: [key(1)],
          incomplete_reason: "roster_limit",
        },
      });
      await expect(resolve()).resolves.toMatchObject({
        graphFetchFailed: true,
        issue: { reason: "roster_limit" },
      });
      expect(transport.request.mock.lastCall?.[0]).toBe(family);
      transport.request.mockResolvedValueOnce({ status: 404 });
      transport.request.mockResolvedValueOnce({
        status: 200,
        body: {
          coverage: "locally_indexed",
          consistency: "snapshot",
          evidence: "verified_relationships",
          complete: true,
          pubkeys: [],
        },
      });
      await expect(resolve()).resolves.toMatchObject({
        pubkeys: [],
        graphFetchFailed: false,
      });
    });
  }
);
