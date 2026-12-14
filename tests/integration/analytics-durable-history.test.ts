import { describe, expect, it } from "vitest";

import { clearAnalyticsHistory } from "~/features/analytics/data/clear-history.server";
import {
  loadContentCheckpoints,
  saveContentCheckpoints,
} from "~/features/analytics/data/content-checkpoints.server";
import {
  pruneAudienceObservations,
  readAudienceObservations,
  saveAudienceObservation,
  saveFollowerObservation,
} from "~/features/analytics/data/follower-history.server";
import { downloadAnalyticsHistory } from "~/features/analytics/data/history-export.server";
import { loadAnalyticsHistory } from "~/features/analytics/data/history.server";
import { savePublishingWeek } from "~/features/analytics/data/publishing-history.server";
import { saveWeeklyReview } from "~/features/analytics/data/weekly-review-store.server";
import { loadFollowerTrends } from "~/features/analytics/follower-trends.server";
import type { Milestone } from "~/features/analytics/milestones";
import type { WeeklyEvidence } from "~/features/analytics/weekly-review";
import { pruneAnalyticsHistory } from "~/features/analytics/weekly-review.server";
import { weeklyWindow } from "~/features/analytics/weekly-window.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

const pubkey = "a".repeat(64);
const eventId = "c".repeat(64);
const old = new Date("2025-03-31T12:00:00Z");
const week = weeklyWindow("Europe/Riga", old);
const eventDate = new Date(week.start * 1000);
const checkpoint: Milestone = {
  id: eventId,
  created_at: week.start,
  format: "text",
  hours: 24,
  covered: true,
  captured_at: old.toISOString(),
  replies: 1,
  reactions: 8,
  reposts: 0,
  zaps: 1,
  sats: 20,
};

function evidence(revision: string, sats: number): WeeklyEvidence {
  return {
    pubkey,
    start: week.start,
    end: week.end,
    coverage_start: week.start,
    revision: revision.repeat(64),
    conversations: { status: "covered", count: 0, items: [] },
    support: {
      status: "covered",
      count: 1,
      items: [
        {
          id: "b".repeat(64),
          at: week.start,
          sats,
          target: "profile",
          target_id: "",
        },
      ],
    },
    provenance: null,
  };
}

describe.skipIf(
  !explicitTestDatabaseUrl(process.env) ||
    process.env["SKIP_DATABASE_TESTS"] === "true"
)("durable paid Analytics history", () => {
  it("preserves old aggregates, exports scoped corrections and clears history without restoring it", async () => {
    const owner = await prisma.user.create({
      data: { npub: `durable-owner-${crypto.randomUUID()}` },
    });
    const other = await prisma.user.create({
      data: { npub: `durable-other-${crypto.randomUUID()}` },
    });
    const account = { pubkey, paid: true };
    const selected = {
      nostrEventId: eventId,
      eventCreatedAt: eventDate,
      kind: 1,
    };
    const correctionAt = new Date(+old + 60_000);
    const badCheckAt = new Date(+old + 120_000);
    const scope = { userId: owner.id };
    try {
      await prisma.post.create({
        data: {
          userId: owner.id,
          currentState: "PUBLISHED",
          scheduledAtUtc: eventDate,
          publishedAt: eventDate,
        },
      });
      await saveWeeklyReview(owner.id, week, evidence("1", 20), old);
      await saveWeeklyReview(owner.id, week, evidence("2", 33), correctionAt);
      await saveWeeklyReview(other.id, week, evidence("3", 99), old);
      await saveContentCheckpoints(owner.id, pubkey, [checkpoint]);
      await saveContentCheckpoints(owner.id, pubkey, [
        {
          ...checkpoint,
          reactions: 7,
          captured_at: correctionAt.toISOString(),
        },
      ]);
      await saveContentCheckpoints(owner.id, pubkey, [
        {
          ...checkpoint,
          covered: false,
          reactions: 1,
          captured_at: badCheckAt.toISOString(),
        },
      ]);
      await saveFollowerObservation(owner.id, 123, old);
      await saveFollowerObservation(other.id, 912, old);
      await saveFollowerObservation(other.id, 975, new Date());

      const version = "local-audience-v1";
      const readyZero = { status: "ready", count: 0 };
      const qualifiedGap = { status: "pending", generation: 5 };
      await saveAudienceObservation(
        owner.id,
        version,
        correctionAt,
        readyZero,
        qualifiedGap
      );
      // A late worker must not rewrite a newer observation from the same UTC day.
      await saveAudienceObservation(
        owner.id,
        version,
        old,
        { status: "ready", count: 99 },
        { status: "unknown" }
      );
      await saveAudienceObservation(
        other.id,
        version,
        old,
        { status: "ready", count: 100 },
        { status: "unknown" }
      );
      await savePublishingWeek(owner.id, pubkey, week, old);
      await pruneAnalyticsHistory(new Date("2026-03-01T12:00:00Z"));
      expect(await prisma.analyticsWeeklyReview.count({ where: scope })).toBe(
        0
      );
      expect(
        await loadAnalyticsHistory(owner.id, account, new URLSearchParams())
      ).toMatchObject({
        items: [
          {
            timezone: "Europe/Riga",
            replies: 0,
            sats: "33",
            published: 1,
            correctedAt: correctionAt,
          },
        ],
      });
      expect(
        await loadAnalyticsHistory(
          owner.id,
          { ...account, paid: false },
          new URLSearchParams()
        )
      ).toMatchObject({
        items: [],
      });
      expect(
        await loadAnalyticsHistory(
          owner.id,
          account,
          new URLSearchParams({ category: "audience" })
        )
      ).toMatchObject({
        items: [{ count: 123 }],
      });
      expect(
        await loadAnalyticsHistory(
          other.id,
          account,
          new URLSearchParams({ category: "audience" })
        )
      ).toMatchObject({ items: [{ count: 975 }, { count: 912 }] });
      expect(
        await loadFollowerTrends(
          owner.id,
          "Europe/Riga",
          new URLSearchParams("days=365&through=2025-03-31"),
          new Date("2026-03-01T12:00:00Z")
        )
      ).toMatchObject({ points: [{ count: 123 }], change: null });
      expect(
        await loadContentCheckpoints(owner.id, pubkey, selected)
      ).toMatchObject([
        {
          reactions: 7,
          covered: true,
          corrected_at: correctionAt.toISOString(),
        },
      ]);
      await prisma.analyticsFollowerObservation.createMany({
        data: Array.from({ length: 250 }, (_, day) => ({
          userId: owner.id,
          day: new Date(Date.UTC(2023, 0, day + 1)),
          checkedAt: new Date(Date.UTC(2023, 0, day + 1)),
          count: day + 1,
        })),
      });
      const firstAudiencePage = await loadAnalyticsHistory(
        owner.id,
        account,
        new URLSearchParams({ category: "audience" })
      );
      expect(firstAudiencePage.items).toHaveLength(26);
      expect(firstAudiencePage.next).toBeTruthy();
      const nextAudiencePage = await loadAnalyticsHistory(
        owner.id,
        account,
        new URLSearchParams({
          category: "audience",
          before: firstAudiencePage.next ?? "",
        })
      );
      expect(nextAudiencePage.items).toHaveLength(26);
      expect(nextAudiencePage.items[0]).toMatchObject({ count: 225 });
      const file = await downloadAnalyticsHistory(owner.id).text();
      expect(file).toContain('"sats":"33"');
      expect(file).toContain('"type":"checkpoint"');
      expect(file).toContain('"type":"publishing"');
      expect(file.match(/"type":"correction"/g)).toHaveLength(2);
      expect(file.match(/"type":"followers"/g)).toHaveLength(251);
      expect(await readAudienceObservations(owner.id, old, badCheckAt)).toEqual(
        [
          {
            checkedAt: correctionAt,
            observed: readyZero,
            qualified: qualifiedGap,
          },
        ]
      );
      expect(
        await readAudienceObservations(owner.id, old, correctionAt)
      ).toEqual([]);
      const audienceLines = file
        .split("\n")
        .filter((line) => line.includes('"type":"audience"'));
      expect(audienceLines).toHaveLength(1);
      expect(JSON.parse(audienceLines[0] ?? "{}") as unknown).toMatchObject({
        type: "audience",
        data: {
          version,
          checkedAt: correctionAt.toISOString(),
          observed: readyZero,
          qualified: qualifiedGap,
        },
      });
      const header = JSON.parse(file.split("\n")[0] ?? "{}") as {
        metricDefinitions?: Record<string, unknown>;
      };
      expect(header.metricDefinitions?.["followers"]).toEqual({
        source: "nostrmash",
        definition: "legacy-indexed-follower-count",
        version: 1,
        coverage: "locally_indexed",
        observedAtField: "checkedAt",
      });
      expect(file).not.toContain('"sats":"99"');
      expect(file).not.toContain('"target_id"');

      expect(await clearAnalyticsHistory(owner.id)).toBe(true);
      expect(
        await saveWeeklyReview(owner.id, week, evidence("4", 50), new Date())
      ).toBe(false);
      await saveContentCheckpoints(owner.id, pubkey, [
        { ...checkpoint, captured_at: new Date().toISOString() },
      ]);
      await saveFollowerObservation(owner.id, 999, old);
      await saveAudienceObservation(
        owner.id,
        version,
        old,
        readyZero,
        qualifiedGap
      );
      expect(
        await prisma.analyticsAudienceObservation.count({ where: scope })
      ).toBe(0);
      expect(
        await prisma.analyticsAudienceObservation.count({
          where: { userId: other.id },
        })
      ).toBe(1);
      await savePublishingWeek(owner.id, pubkey, week, new Date());
      expect(
        (await downloadAnalyticsHistory(owner.id).text()).trim().split("\n")
      ).toHaveLength(1);
      expect(await loadContentCheckpoints(owner.id, pubkey, selected)).toEqual(
        []
      );
      expect(await prisma.post.count({ where: scope })).toBe(1);
      expect(
        await prisma.analyticsWeeklyArchive.count({
          where: { userId: other.id },
        })
      ).toBe(1);
    } finally {
      await prisma.user.deleteMany({
        where: { id: { in: [owner.id, other.id] } },
      });
    }
  });
  it("expires only bounded old v1 rows, skips a concurrent lock and keeps legacy history", async () => {
    const owner = await prisma.user.create({
      data: { npub: `retention-owner-${crypto.randomUUID()}` },
    });
    const cutoff = new Date("2025-02-01T00:00:00Z");
    const day = (date: number) => new Date(Date.UTC(2025, 0, date));
    const audience = (version: string, value: Date) => ({
      userId: owner.id,
      version,
      day: value,
      checkedAt: value,
      observed: { status: "ready", count: 0 },
      qualified: { status: "pending" },
    });
    const v1 = "local-audience-v1";
    try {
      await prisma.analyticsAudienceObservation.createMany({
        data: [
          audience(v1, day(1)),
          audience(v1, day(2)),
          audience(v1, day(3)),
          audience(v1, cutoff),
          audience("local-audience-future", day(1)),
        ],
      });
      await saveFollowerObservation(owner.id, 123, day(1));

      // Keep the first expired candidate locked while the worker claims its batch.
      await prisma.$transaction(async (lockingTx) => {
        await lockingTx.$queryRaw`
          SELECT 1 FROM "AnalyticsAudienceObservation"
          WHERE "userId" = ${owner.id} AND "version" = ${v1} AND "day" = '2025-01-01'
          FOR UPDATE
        `;
        expect(await pruneAudienceObservations(cutoff, 2)).toBe(1);
      });

      const remainingV1 = await prisma.analyticsAudienceObservation.findMany({
        where: { userId: owner.id, version: v1 },
        orderBy: { day: "asc" },
        select: { day: true },
      });
      expect(remainingV1.map(({ day }) => day)).toEqual([
        day(1),
        day(3),
        cutoff,
      ]);

      expect(await pruneAudienceObservations(cutoff, 1)).toBe(1);
      expect(await pruneAudienceObservations(cutoff, 1)).toBe(1);
      expect(await pruneAudienceObservations(cutoff, 1)).toBe(0);
      expect(
        await prisma.analyticsAudienceObservation.count({
          where: { userId: owner.id },
        })
      ).toBe(2);
      expect(
        await prisma.analyticsFollowerObservation.findFirst({
          where: { userId: owner.id },
          select: { count: true },
        })
      ).toEqual({ count: 123 });
    } finally {
      await prisma.user.delete({ where: { id: owner.id } });
    }
  });
});
