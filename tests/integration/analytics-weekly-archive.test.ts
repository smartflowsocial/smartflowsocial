import { describe, expect, it } from "vitest";

import { listWeeklyArchives } from "~/features/analytics/data/weekly-archive.server";
import { saveWeeklyReview } from "~/features/analytics/data/weekly-review-store.server";
import {
  type WeeklyEvidence,
  weeklyTotals,
} from "~/features/analytics/weekly-review";
import { weeklyWindow } from "~/features/analytics/weekly-window.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

const check = new Date("2026-12-07T08:00:00Z");
const window = weeklyWindow("Europe/Riga", check);
const pubkey = "a".repeat(64);
const checkedAfter = (minutes: number) => new Date(+check + minutes * 60_000);
const pending = { status: "pending" as const, count: null, items: [] as [] };

function evidence(revision: string, sats: number): WeeklyEvidence {
  return {
    pubkey,
    start: window.start,
    end: window.end,
    coverage_start: window.start,
    revision: revision.repeat(64),
    conversations: { status: "covered", count: 0, items: [] },
    support: {
      status: "covered",
      count: 1,
      items: [
        {
          id: "b".repeat(64),
          at: window.start,
          sats,
          target: "profile",
          target_id: "",
        },
      ],
    },
    provenance: {
      measurement: {
        source: "nostrmash",
        dictionary_version: "1",
        projection_version: "weekly-v3",
      },
      measured_at: check.toISOString(),
      coverage: {
        retained_from: window.start,
        conversations_reason: "indexed_scope_confirmed",
        support_reason: "indexed_scope_confirmed",
      },
    },
  };
}

describe.skipIf(
  !explicitTestDatabaseUrl(process.env) ||
    process.env["SKIP_DATABASE_TESTS"] === "true"
)("weekly analytics archive", () => {
  it("preserves complete paid totals through partial checks and late writes", async () => {
    const user = await prisma.user.create({
      data: { npub: `analytics-archive-${crypto.randomUUID()}` },
    });
    const current = evidence("c", 30);
    const corrected = evidence("d", 42);
    const partial = { ...evidence("e", 20), support: pending };
    const unavailable = {
      ...partial,
      revision: "0".repeat(64),
      conversations: pending,
    };
    const read = (profile = pubkey) =>
      listWeeklyArchives(user.id, profile, window.start, window.end);

    try {
      await saveWeeklyReview(
        user.id,
        window,
        current,
        check,
        weeklyTotals(current, window)
      );
      await saveWeeklyReview(user.id, window, unavailable, check);
      expect(await read()).toEqual([]);

      await saveWeeklyReview(user.id, window, current, check);
      await saveWeeklyReview(user.id, window, corrected, checkedAfter(1));
      await saveWeeklyReview(user.id, window, partial, checkedAfter(2));
      await saveWeeklyReview(user.id, window, current, check);

      expect(await read()).toEqual([
        {
          start: window.start,
          end: window.end,
          checkedAt: checkedAfter(1).toISOString(),
          provenance: corrected.provenance,
          totals: {
            conversations: "covered",
            replies: 0,
            support: "covered",
            sats: 42,
            receipts: 1,
          },
        },
      ]);
      expect(await read("f".repeat(64))).toEqual([]);
      const archive = await prisma.analyticsWeeklyArchive.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(archive.sourceRevision).toBe(corrected.revision);
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }

    expect(await read()).toEqual([]);
  });
});
