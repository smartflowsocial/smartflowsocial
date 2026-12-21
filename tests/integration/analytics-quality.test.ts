import { describe, expect, it, vi } from "vitest";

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
  nextWeeklyCheckAt,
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
      expect(await nextWeeklyCheckAt("nonexistent-account")).toBeNull();
      await prisma.user.update({
        where: { id: user.id },
        data: { analyticsNextCheckAt: now },
      });
      expect(await nextWeeklyCheckAt(user.id)).toEqual(now);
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
      for (const [index, delay] of [15, 16, -1, null, null, null].entries()) {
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
      const readIndex = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        Response.json({
          measured_at: now.toISOString(),
          measurement: {
            source: "nostrmash",
            dictionary_version: "1",
            projection_version: "note-counts-v1",
          },
          items: [
            {
              event_id: "2".repeat(64),
              status: "available",
              first_indexed_at: yesterday.toISOString(),
              counts: {
                reaction_count: 7,
                reply_count: 0,
                repost_count: 0,
                zap_count: 0,
                zap_msats: 0,
                quote_count: 0,
              },
            },
            { event_id: "3".repeat(64), status: "missing" },
            {
              event_id: "4".repeat(64),
              status: "available",
              first_indexed_at: new Date(+now - 14 * 60_000).toISOString(),
              counts: {
                reaction_count: 0,
                reply_count: 0,
                repost_count: 0,
                zap_count: 0,
                zap_msats: 0,
                quote_count: 0,
              },
            },
          ],
        })
      );
      const window = weeklyWindow("UTC", now);
      const weekly = {
        startAt: new Date(window.start * 1000),
        endAt: new Date(window.end * 1000),
        timezone: "UTC",
      };
      for (const [subject, paid, revision, evidence] of [
        [
          user.id,
          true,
          "earlier",
          {
            conversations: { status: "covered" },
            support: { status: "pending" },
          },
        ],
        [
          user.id,
          true,
          "latest",
          {
            conversations: { status: "covered" },
            support: { status: "covered" },
          },
        ],
        [
          freeUser.id,
          false,
          "free",
          { conversations: "observed", support: "covered" },
        ],
      ] as const) {
        await prisma.analyticsWeeklyReview.create({
          data: {
            ...weekly,
            userId: subject,
            isDetailed: paid,
            revision,
            evidence,
            checkedAt: revision === "earlier" ? yesterday : now,
          },
        });
      }
      const result = await readAnalyticsQuality(now);
      expect(readIndex).toHaveBeenCalledOnce();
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
        total: 6,
        canonical: 2,
        timed: 2,
        notChecked: 3,
        indexMiss: 1,
        publishP95Seconds: 957,
        verified: {
          overdue: 1,
          notIndexed: 1,
          withinWindow: 1,
          unknown: 1,
          unchecked: 0,
          untimedCanonical: 0,
          eligible: 3,
          onTime: 1,
        },
      });
      expect(result.weeklyCoverage).toEqual([
        {
          detailed: false,
          total: 1,
          conversationsCovered: 0,
          supportCovered: 1,
          bothCovered: 0,
        },
        {
          detailed: true,
          total: 1,
          conversationsCovered: 1,
          supportCovered: 1,
          bothCovered: 1,
        },
      ]);
      expect(await readRecentPublicationInventory([], now)).toEqual([]);
      await collectRecentPublicationInventory([user.id], now);
      expect((await pruneMobileVitals(now)).count).toBe(1);
    } finally {
      vi.restoreAllMocks();
      await prisma.analyticsMobileVitalBucket.deleteMany({
        where: { day: { gte: expired, lte: now } },
      });
      await prisma.user.delete({ where: { id: user.id } });
      await prisma.user.delete({ where: { id: freeUser.id } });
    }
  });
});
