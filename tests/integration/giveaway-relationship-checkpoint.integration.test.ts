import { afterEach, describe, expect, it, vi } from "vitest";

import {
  readGiveawayRelationshipCheckpoint,
  saveGiveawayRelationshipCheckpoint,
  updateGiveawayIfUnchanged,
} from "~/features/giveaway/repositories/giveaway-actions-data.server";
import {
  claimOutboxEvent,
  getUnprocessedOutboxEvents,
} from "~/infra/outbox/outbox.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

const finance = vi.hoisted(() => ({
  financialCustody: vi.fn(),
  protectGiveawayObligation: vi.fn(),
}));
vi.mock("~/lib/nostrmash-financial-custody.server", () => finance);

const testUrl = explicitTestDatabaseUrl(process.env);

describe.skipIf(!testUrl || process.env["SKIP_DATABASE_TESTS"] === "true")(
  "giveaway relationship checkpoint persistence",
  () => {
    const users: string[] = [];

    async function createGiveaway() {
      const user = await prisma.user.create({
        data: { npub: `witness-fixture-${crypto.randomUUID()}` },
      });
      users.push(user.id);
      return prisma.giveaway.create({
        data: {
          userId: user.id,
          status: "PREVIEWED",
          scopeType: "SINGLE_POST",
          scopeReference: {},
          engagementTypes: ["REACTION"],
          winnerCount: 1,
          winnerSnapshot: [{ pubkey: "witness-fixture" }],
          lastPreviewMeta: { relationshipCandidateHash: "fixture" },
        },
      });
    }

    afterEach(async () => {
      vi.resetAllMocks();
      await prisma.user.deleteMany({ where: { id: { in: users.splice(0) } } });
    });

    it.each([true, false])(
      "keeps the preview on custody refusal and reserves once on retry (relationship filter %s)",
      async (filtered) => {
        const giveaway = await createGiveaway();
        const custody = {};
        finance.financialCustody.mockReturnValue(custody);
        finance.protectGiveawayObligation.mockRejectedValueOnce(
          new Error("refused")
        );
        await saveGiveawayRelationshipCheckpoint(giveaway, "", {
          revision: "saved",
        });
        const lock = () =>
          updateGiveawayIfUnchanged(
            giveaway,
            { status: "LOCKED", lockedAt: new Date(), plannedPayoutSats: 42 },
            filtered ? performance.now() + 5000 : undefined
          );
        await expect(lock()).rejects.toThrow("refused");
        expect(
          await readGiveawayRelationshipCheckpoint(giveaway)
        ).toMatchObject({
          checkpoint: { revision: "saved" },
        });
        expect(await lock()).toBe(true);
        expect(await lock()).toBe(false);
        expect(finance.protectGiveawayObligation).toHaveBeenCalledTimes(2);
        expect(finance.protectGiveawayObligation).toHaveBeenLastCalledWith(
          expect.anything(),
          custody,
          expect.objectContaining({
            id: giveaway.id,
            winnerSnapshot: giveaway.winnerSnapshot,
            status: "LOCKED",
            plannedPayoutSats: 42,
          })
        );
      }
    );

    it("persists one concurrent checkpoint and fences an expired or stale lock", async () => {
      const giveaway = await createGiveaway();
      const writes = await Promise.all([
        saveGiveawayRelationshipCheckpoint(giveaway, "", { revision: "first" }),
        saveGiveawayRelationshipCheckpoint(giveaway, "", {
          revision: "second",
        }),
      ]);
      expect(writes.filter(Boolean)).toHaveLength(1);
      const saved = await readGiveawayRelationshipCheckpoint(giveaway);
      expect(saved).toEqual({
        checkpoint: { revision: writes[0] ? "first" : "second" },
        jobStopped: false,
      });
      expect(
        await updateGiveawayIfUnchanged(
          giveaway,
          { status: "LOCKED" },
          performance.now() - 1
        )
      ).toBe(false);

      await prisma.giveaway.update({
        where: { id: giveaway.id },
        data: { winnerSnapshot: [{ pubkey: "replacement" }] },
      });
      expect(
        await updateGiveawayIfUnchanged(
          giveaway,
          { status: "LOCKED" },
          performance.now() + 5000
        )
      ).toBe(false);
      expect(
        await saveGiveawayRelationshipCheckpoint(
          giveaway,
          writes[0] ? "first" : "second",
          null
        )
      ).toBe(false);
    });

    it("schedules one existing outbox row and rejects a replaced worker claim", async () => {
      const giveaway = await createGiveaway();
      const idempotencyKey = `giveaway-relationship-${giveaway.id}`;
      try {
        expect(
          await saveGiveawayRelationshipCheckpoint(
            giveaway,
            "",
            { revision: "initial" },
            { schedule: true }
          )
        ).toBe(true);
        const first = await prisma.outboxEvent.findUniqueOrThrow({
          where: { idempotencyKey },
        });
        const jobs = await getUnprocessedOutboxEvents(50, new Date(), {
          giveawayRelationships: true,
        });
        expect(jobs.map(({ id }) => id)).toContain(first.id);
        const publishing = await getUnprocessedOutboxEvents(50);
        expect(publishing.map(({ id }) => id)).not.toContain(first.id);
        const claim = await claimOutboxEvent({ eventId: first.id });
        if (!claim) throw new Error("Missing test claim");
        expect(
          await saveGiveawayRelationshipCheckpoint(
            giveaway,
            "initial",
            { revision: "advanced" },
            { claim: { eventId: first.id, lockId: claim.lockId } }
          )
        ).toBe(true);
        await prisma.outboxEvent.update({
          where: { id: first.id },
          data: { processingLockExpiresAt: new Date(0) },
        });
        expect(
          await saveGiveawayRelationshipCheckpoint(
            giveaway,
            "advanced",
            { revision: "expired" },
            { claim: { eventId: first.id, lockId: claim.lockId } }
          )
        ).toBe(false);
        expect(
          await saveGiveawayRelationshipCheckpoint(
            giveaway,
            "advanced",
            { revision: "replaced" },
            { schedule: true }
          )
        ).toBe(true);
        expect(
          await saveGiveawayRelationshipCheckpoint(
            giveaway,
            "replaced",
            { revision: "obsolete" },
            { claim: { eventId: first.id, lockId: claim.lockId } }
          )
        ).toBe(false);
        expect(
          await prisma.outboxEvent.findUniqueOrThrow({
            where: { idempotencyKey },
          })
        ).toMatchObject({
          id: first.id,
          processingLockId: null,
        });
        expect(
          await readGiveawayRelationshipCheckpoint(giveaway)
        ).toMatchObject({
          checkpoint: { revision: "replaced" },
        });
      } finally {
        await prisma.outboxEvent.deleteMany({ where: { idempotencyKey } });
      }
    });

    it("clears the private checkpoint atomically when the preview locks", async () => {
      const giveaway = await createGiveaway();
      expect(
        await saveGiveawayRelationshipCheckpoint(giveaway, "", {
          revision: "initial",
        })
      ).toBe(true);
      expect(
        await updateGiveawayIfUnchanged(
          giveaway,
          { status: "LOCKED" },
          performance.now() + 5000
        )
      ).toBe(true);
      expect(
        await updateGiveawayIfUnchanged(
          giveaway,
          { status: "LOCKED" },
          performance.now() + 5000
        )
      ).toBe(false);
      expect(
        await prisma.$queryRaw`
      SELECT status::text, "relationshipCheckpoint" AS checkpoint FROM "Giveaway"
      WHERE id = ${giveaway.id}
    `
      ).toEqual([{ status: "LOCKED", checkpoint: null }]);
    });
  }
);
