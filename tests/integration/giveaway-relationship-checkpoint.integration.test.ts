import { afterEach, describe, expect, it } from "vitest";

import {
  readGiveawayRelationshipCheckpoint,
  saveGiveawayRelationshipCheckpoint,
  updateGiveawayIfUnchanged,
} from "~/features/giveaway/repositories/giveaway-actions-data.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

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
      await prisma.user.deleteMany({ where: { id: { in: users.splice(0) } } });
    });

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
