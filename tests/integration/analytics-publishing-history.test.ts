import { describe, expect, it } from "vitest";

import { clearAnalyticsHistory } from "~/features/analytics/data/clear-history.server";
import { downloadAnalyticsHistory } from "~/features/analytics/data/history-export.server";
import { savePublishingWeek } from "~/features/analytics/data/publishing-history.server";
import { deliveryArchiveDelayMs } from "~/features/analytics/publishing-delivery";
import { loadPublishingHistory } from "~/features/analytics/publishing-history.server";
import {
  earlierWeeklyWindows,
  weeklyDates,
  weeklyWindow,
} from "~/features/analytics/weekly-window.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

const pubkey = "a".repeat(64);
const otherPubkey = "b".repeat(64);
const timezone = "Europe/Riga";
const now = new Date("2026-03-31T12:00:00Z");
const window = weeklyWindow(timezone, now);
const queuedAt = new Date(window.start * 1000 + 43_200_000);
const threshold = window.end * 1000 + deliveryArchiveDelayMs;

describe.skipIf(
  !explicitTestDatabaseUrl(process.env) ||
    process.env["SKIP_DATABASE_TESTS"] === "true"
)("saved publishing queue outcomes", () => {
  it("keeps a completed week's first aggregate across record changes and history reads", async () => {
    const owner = await prisma.user.create({
      data: { npub: `delivery-history-${crypto.randomUUID()}` },
    });
    const other = await prisma.user.create({
      data: { npub: `delivery-history-other-${crypto.randomUUID()}` },
    });

    try {
      const queue = await prisma.queueType.create({
        data: { userId: owner.id, name: "Original queue", scheduleConfig: {} },
      });
      const post = await prisma.post.create({
        data: {
          userId: owner.id,
          caption: "Private caption excluded from the archive",
          queueTypeId: queue.id,
          currentState: "PUBLISHED",
          scheduledAtUtc: queuedAt,
          publishedAt: new Date(+queuedAt + 5_000),
        },
      });
      await prisma.post.create({
        data: {
          userId: owner.id,
          currentState: "FAILED",
          scheduledAtUtc: queuedAt,
        },
      });
      await prisma.post.create({
        data: {
          userId: other.id,
          currentState: "FAILED",
          scheduledAtUtc: queuedAt,
        },
      });

      const archivedRow = () =>
        prisma.analyticsPublishingWeek.findFirst({
          where: { userId: owner.id, pubkey, timezone },
        });
      await savePublishingWeek(
        owner.id,
        pubkey,
        window,
        new Date(threshold - 1)
      );
      expect(await archivedRow()).toMatchObject({ queueDelivery: null });
      await savePublishingWeek(owner.id, pubkey, window, new Date(threshold));
      const frozen = (await archivedRow())?.queueDelivery;
      expect(frozen).toMatchObject({
        version: 1,
        graceMinutes: 15,
        capturedAt: new Date(threshold).toISOString(),
        groups: [
          { id: queue.id, name: "Original queue", counts: { "on-time": 1 } },
          { id: "none", counts: { failed: 1 } },
        ],
      });

      await prisma.post.delete({ where: { id: post.id } });
      await prisma.queueType.delete({ where: { id: queue.id } });
      await savePublishingWeek(owner.id, pubkey, window, now);
      expect((await archivedRow())?.queueDelivery).toEqual(frozen);

      const recentFrom = weeklyDates(window).from;
      const earlier = earlierWeeklyWindows(window, 2);
      const empty = earlier[1]!;
      await savePublishingWeek(owner.id, pubkey, empty, now);
      await savePublishingWeek(other.id, pubkey, window, now);
      const changedTimezone = { pubkey, timezone: "UTC" };
      const utcWindow = weeklyWindow(changedTimezone.timezone, now);
      await savePublishingWeek(owner.id, pubkey, utcWindow, now);
      expect(
        await prisma.analyticsPublishingWeek.count({
          where: { userId: owner.id, timezone: "UTC", pubkey },
        })
      ).toBe(1);
      const params = new URLSearchParams({
        deliveryWeeks: "52",
        deliveryWeek: recentFrom,
      });
      const history = await loadPublishingHistory(
        owner.id,
        changedTimezone,
        params,
        now
      );
      expect(history.timeline).toHaveLength(52);
      expect(history.selected?.snapshots).toMatchObject([
        {
          start: window.start,
          end: window.end,
          timezone,
          totals: { "on-time": 1, failed: 1 },
        },
      ]);
      expect(history.timeline[1]?.totals).toBeNull();
      expect(history.timeline[2]?.totals).toEqual({});
      const old = earlierWeeklyWindows(window, 60).at(-1)!;
      await savePublishingWeek(owner.id, pubkey, old, now);
      const previousYear = await loadPublishingHistory(
        owner.id,
        changedTimezone,
        new URLSearchParams({ deliveryThrough: weeklyDates(old).to }),
        now
      );
      expect(previousYear.through).toBe(weeklyDates(old).from);
      expect(previousYear.selected?.snapshots[0]?.totals).toEqual({});
      const unrelatedIdentity = await loadPublishingHistory(
        owner.id,
        { pubkey: otherPubkey, timezone },
        params,
        new Date(threshold - 1)
      );
      expect(
        unrelatedIdentity.timeline.every(({ totals }) => totals === null)
      ).toBe(true);

      const exportData = await downloadAnalyticsHistory(owner.id).text();
      expect(exportData).toContain('"queueDelivery":');
      expect(exportData).toContain("Original queue");
      expect(exportData).not.toContain(
        "Private caption excluded from the archive"
      );
      expect(exportData).not.toContain(post.id);

      await Promise.all([
        clearAnalyticsHistory(owner.id),
        savePublishingWeek(owner.id, pubkey, window, now),
      ]);
      const after = await loadPublishingHistory(
        owner.id,
        changedTimezone,
        params,
        now
      );
      expect(after.timeline.every(({ totals }) => totals === null)).toBe(true);
      expect(
        await prisma.analyticsPublishingWeek.count({
          where: { userId: owner.id },
        })
      ).toBe(0);
      expect(
        await prisma.analyticsPublishingWeek.count({
          where: { userId: other.id },
        })
      ).toBe(1);
    } finally {
      await prisma.user.deleteMany({
        where: { id: { in: [owner.id, other.id] } },
      });
    }
  });
});
