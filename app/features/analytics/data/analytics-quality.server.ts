import { isSubscriptionActiveForGating } from "~/features/payments/subscriptions.server";
import { prisma } from "~/lib/prisma.server";

import {
  readRecentPublicationInventory,
  recentPublicationStart,
} from "./post-analytics-store.server";

type MobileVital = "LCP" | "INP";

const DAY_MS = 86_400_000;
const mobileTargets = {
  LCP: { targetMs: 2500, width: 100, overflowMs: 10_000 },
  INP: { targetMs: 200, width: 10, overflowMs: 1_000 },
} as const;

export function recordMobileVital(
  metric: MobileVital,
  value: number,
  now = new Date()
) {
  const { width, overflowMs } = mobileTargets[metric];
  const lowerMs = Math.min(overflowMs, Math.floor(value / width) * width);
  const day = now.toISOString().slice(0, 10);
  return prisma.$executeRaw`
    INSERT INTO "AnalyticsMobileVitalBucket" ("day", "metric", "lowerMs", "samples")
    VALUES (${day}::date, ${metric}, ${lowerMs}, 1)
    ON CONFLICT ("day", "metric", "lowerMs") DO UPDATE
    SET "samples" = "AnalyticsMobileVitalBucket"."samples" + 1
  `;
}

export function pruneMobileVitals(now: Date) {
  const oldest = new Date(+now - 14 * DAY_MS).toISOString().slice(0, 10);
  return prisma.analyticsMobileVitalBucket.deleteMany({
    where: { day: { lt: `${oldest}T00:00:00.000Z` } },
  });
}

function mobileVitalSummary(
  metric: MobileVital,
  buckets: Array<{ lowerMs: number; samples: number }>
) {
  const { targetMs, width, overflowMs } = mobileTargets[metric];
  const samples = buckets.reduce((total, row) => total + row.samples, 0);
  if (!samples) return { samples, targetMs, p75: null };

  const rank = Math.ceil(samples * 0.75);
  let cumulative = 0;
  const bucket = buckets.find(({ samples: count }) => {
    cumulative += count;
    return cumulative >= rank;
  });
  const lowerMs = bucket?.lowerMs ?? 0;
  return {
    samples,
    targetMs,
    p75: { lowerMs, upperMs: lowerMs === overflowMs ? null : lowerMs + width },
  };
}

async function readCollectionQuality(now: Date) {
  const oldest = recentPublicationStart(now);
  const candidates = await prisma.$queryRaw<Array<{ userId: string }>>`
    SELECT "userId" FROM "Post"
      WHERE "currentState" = 'PUBLISHED' AND NOT repost AND "publishedAt" BETWEEN ${oldest} AND ${now}
        AND "nostrEventId" ~ '^[0-9a-f]{64}$'
    UNION
    SELECT "userId" FROM "LongFormPost"
      WHERE "currentState" = 'PUBLISHED' AND "publishedAt" BETWEEN ${oldest} AND ${now}
        AND "nostrEventId" ~ '^[0-9a-f]{64}$'
  `;
  const active: string[] = [];
  for (let offset = 0; offset < candidates.length; offset += 8) {
    const batch = await Promise.all(
      candidates.slice(offset, offset + 8).map(async ({ userId }) => {
        if (await isSubscriptionActiveForGating(userId)) return userId;
        return null;
      })
    );
    active.push(...batch.filter((userId) => userId !== null));
  }
  const inventory = await readRecentPublicationInventory(active, now);
  const canonical = inventory.find((row) => row.state === "canonical");
  return {
    total: inventory.reduce((sum, row) => sum + row.total, 0),
    canonical: canonical?.total ?? 0,
    timed: canonical?.timed ?? 0,
    onTime: canonical?.onTime ?? 0,
    notChecked:
      inventory.find((row) => row.state === "not_checked")?.total ?? 0,
    indexMiss: inventory.find((row) => row.state === "index_miss")?.total ?? 0,
    cached: inventory.find((row) => row.state === "cached")?.total ?? 0,
    unavailable:
      inventory.find((row) => row.state === "unavailable")?.total ?? 0,
  };
}

export async function readAnalyticsQuality(now = new Date()) {
  const firstDay = new Date(+now - 6 * DAY_MS).toISOString().slice(0, 10);
  const lastDay = now.toISOString().slice(0, 10);
  const [vitals, preferences, collection] = await Promise.all([
    prisma.analyticsMobileVitalBucket.groupBy({
      by: ["metric", "lowerMs"],
      where: {
        day: {
          gte: `${firstDay}T00:00:00.000Z`,
          lte: `${lastDay}T00:00:00.000Z`,
        },
      },
      _sum: { samples: true },
      orderBy: { lowerMs: "asc" },
    }),
    prisma.analyticsFindingPreference.groupBy({
      by: ["rule", "shownFirst", "preferred"],
      where: { recordedAt: { gte: new Date(+now - 30 * DAY_MS), lte: now } },
      _count: { _all: true },
      orderBy: [{ rule: "desc" }, { shownFirst: "asc" }, { preferred: "asc" }],
    }),
    readCollectionQuality(now),
  ]);
  const mobile = (metric: MobileVital) =>
    mobileVitalSummary(
      metric,
      vitals
        .filter((row) => row.metric === metric)
        .map(({ lowerMs, _sum }) => ({ lowerMs, samples: _sum.samples ?? 0 }))
    );
  return {
    collection,
    mobile: { LCP: mobile("LCP"), INP: mobile("INP") },
    preferences: preferences.map(({ rule, shownFirst, preferred, _count }) => ({
      rule,
      shownFirst,
      preferred,
      total: _count._all,
    })),
  };
}
