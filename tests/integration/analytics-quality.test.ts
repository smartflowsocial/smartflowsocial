import { describe, expect, it } from "vitest";

import {
  pruneMobileVitals,
  readAnalyticsQuality,
  recordMobileVital,
} from "~/features/analytics/data/analytics-quality.server";
import { clearAnalyticsHistory } from "~/features/analytics/data/clear-history.server";
import {
  collectRecentPublicationInventory,
  readRecentPublicationInventory,
} from "~/features/analytics/data/post-analytics-store.server";
import {
  savedFindingPreference,
  saveFindingPreference,
} from "~/features/analytics/data/weekly-review-store.server";
import { weeklyWindow } from "~/features/analytics/weekly-window.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

describe.skipIf(
  !explicitTestDatabaseUrl(process.env) ||
    process.env["SKIP_DATABASE_TESTS"] === "true"
)("creator Analytics quality measurements", () => {
  it("keeps a single preference for the current owned review and clears it with history", async () => {
    const user = await prisma.user.create({
      data: { npub: `analytics-quality-${crypto.randomUUID()}` },
    });
    const now = new Date();
    const window = weeklyWindow("UTC", now);
    const startAt = new Date(window.start * 1000);
    const endAt = new Date(window.end * 1000);
    const revision = "d".repeat(64);
    const makeReview = (version: string, checkedAt: Date) =>
      prisma.analyticsWeeklyReview.create({
        data: {
          userId: user.id,
          startAt,
          endAt,
          timezone: window.timezone,
          revision: version,
          checkedAt,
          evidence: {},
        },
      });
    try {
      const review = await makeReview(revision, new Date(+now - 1000));
      const current = await makeReview("e".repeat(64), now);
      const input = {
        userId: user.id,
        window,
        reviewId: review.id,
        decision: { revision, rule: 101, focus: "conversations" as const },
        shownFirst: "recency" as const,
        preferred: "goal" as const,
      };
      expect(await saveFindingPreference(input)).toBe(false);
      const vote = {
        ...input,
        reviewId: current.id,
        decision: { ...input.decision, revision: current.revision },
      };
      expect(await savedFindingPreference(user.id, window.start)).toBe(false);
      expect(await saveFindingPreference(vote)).toBe(true);
      expect(
        await saveFindingPreference({ ...vote, preferred: "recency" })
      ).toBe(true);
      expect(await savedFindingPreference(user.id, window.start)).toBe(true);
      const quality = await readAnalyticsQuality();
      expect(quality.preferences).toContainEqual({
        rule: 101,
        preferred: "goal",
        shownFirst: "recency",
        total: 1,
      });
      expect(await clearAnalyticsHistory(user.id)).toBe(true);
      expect(await savedFindingPreference(user.id, window.start)).toBe(false);
      expect(await saveFindingPreference(vote)).toBe(false);
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }
  });

  it("aggregates mobile ranges across UTC dates and keeps missing collection timings separate", async () => {
    const now = new Date("2026-02-13T12:00:00Z");
    const yesterday = new Date(+now - 86_400_000);
    const expired = new Date(+now - 15 * 86_400_000);
    const user = await prisma.user.create({
      data: { npub: `analytics-quality-${crypto.randomUUID()}` },
    });
    const freeUser = await prisma.user.create({
      data: { npub: `analytics-quality-free-${crypto.randomUUID()}` },
    });
    try {
      await prisma.plan.upsert({
        where: { id: "creator" },
        create: { id: "creator", name: "Creator", features: {}, price: 10 },
        update: {},
      });
      await prisma.subscription.create({
        data: {
          id: crypto.randomUUID(),
          userId: user.id,
          startDate: yesterday,
          currentPeriodStart: yesterday,
          currentPeriodEnd: new Date(Date.now() + 86_400_000),
          planId: "creator",
          status: "ACTIVE",
        },
      });
      const queue = await prisma.queueType.create({
        data: { userId: user.id, name: "quality fixture", scheduleConfig: {} },
      });
      const freeQueue = await prisma.queueType.create({
        data: {
          userId: freeUser.id,
          name: "free quality fixture",
          scheduleConfig: {},
        },
      });
      await prisma.post.create({
        data: {
          userId: freeUser.id,
          queueTypeId: freeQueue.id,
          nostrEventId: "f".repeat(64),
          publishedAt: yesterday,
          currentState: "PUBLISHED",
        },
      });
      for (const [index, delay] of [15, 16, -1, null].entries()) {
        const nostrEventId = String(index).repeat(64);
        const post = await prisma.post.create({
          data: {
            userId: user.id,
            queueTypeId: queue.id,
            nostrEventId,
            publishedAt: yesterday,
            currentState: "PUBLISHED",
          },
        });
        if (delay === null) continue;
        const canonical = delay >= 0;
        await prisma.trackedAuthorEvent.create({
          data: {
            userId: user.id,
            nostrEventId,
            postId: post.id,
            kind: 1,
            lastSnapshotAttemptAt: now,
            ...(canonical
              ? {
                  firstIndexedAt: yesterday,
                  firstCanonicalSnapshotAt: new Date(
                    +yesterday + delay * 60_000
                  ),
                }
              : {}),
          },
        });
        await prisma.postPerformanceLatest.create({
          data: {
            userId: user.id,
            nostrEventId,
            postId: post.id,
            checkedAt: now,
            missingFromIndex: !canonical,
            countSource: canonical ? "NOSTRMASH" : null,
          },
        });
      }
      await recordMobileVital("LCP", 1200, yesterday);
      await recordMobileVital("LCP", 1201, yesterday);
      await recordMobileVital("LCP", 2499, now);
      await recordMobileVital("LCP", 2500, now);
      await recordMobileVital("INP", 50, expired);
      const result = await readAnalyticsQuality(now);
      expect(result.mobile.LCP).toEqual({
        samples: 4,
        targetMs: 2500,
        p75: { lowerMs: 2400, upperMs: 2500 },
      });
      expect(result.mobile.INP).toEqual({
        samples: 0,
        targetMs: 200,
        p75: null,
      });
      expect(result.collection).toMatchObject({
        total: 4,
        canonical: 2,
        timed: 2,
        onTime: 1,
        notChecked: 1,
        indexMiss: 1,
      });
      expect(await readRecentPublicationInventory([], now)).toEqual([]);
      await collectRecentPublicationInventory([user.id], now);
      expect((await pruneMobileVitals(now)).count).toBe(1);
    } finally {
      await prisma.analyticsMobileVitalBucket.deleteMany({
        where: { day: { gte: expired, lte: now } },
      });
      await prisma.user.delete({ where: { id: user.id } });
      await prisma.user.delete({ where: { id: freeUser.id } });
    }
  });
});
