import {
  NOTE_COUNT_BATCH_SIZE,
  readCanonicalIndexBatch,
} from "~/features/nostrmash/api.server";
import { isSubscriptionActiveForGating } from "~/features/payments/subscriptions.server";
import { prisma } from "~/lib/prisma.server";

import {
  listRecentWithoutCanonicalSnapshot,
  readRecentPublicationInventory,
  recentPublicationStart,
} from "./post-analytics-store.server";

type MobileVital = "LCP" | "INP";

const DAY_MS = 86_400_000;
const COLLECTION_TARGET_MS = 15 * 60_000;
const MAX_INDEX_PROBE = 3 * NOTE_COUNT_BATCH_SIZE;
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
  const [inventory, outstanding] = await prisma.$transaction(
    (tx) =>
      Promise.all([
        readRecentPublicationInventory(active, now, tx),
        listRecentWithoutCanonicalSnapshot(active, now, MAX_INDEX_PROBE, tx),
      ]),
    { isolationLevel: "RepeatableRead" }
  );
  const canonical = inventory.find((row) => row.state === "canonical");
  const total = inventory.reduce((sum, row) => sum + row.total, 0);
  const index = await checkOutstandingIndex(outstanding, now);
  return {
    total,
    canonical: canonical?.total ?? 0,
    timed: canonical?.timed ?? 0,
    notChecked:
      inventory.find((row) => row.state === "not_checked")?.total ?? 0,
    indexMiss: inventory.find((row) => row.state === "index_miss")?.total ?? 0,
    cached: inventory.find((row) => row.state === "cached")?.total ?? 0,
    unavailable:
      inventory.find((row) => row.state === "unavailable")?.total ?? 0,
    publishP95Seconds: canonical?.publishP95Seconds ?? null,
    verified: {
      ...index,
      untimedCanonical: (canonical?.total ?? 0) - (canonical?.timed ?? 0),
      unchecked: total - (canonical?.total ?? 0) - outstanding.length,
      eligible: (canonical?.matured ?? 0) + index.overdue,
      onTime: canonical?.maturedOnTime ?? 0,
    },
  };
}

async function checkOutstandingIndex(
  outstanding: Array<{ nostrEventId: string; publishedAt: Date }>,
  now: Date
) {
  const ids = [...new Set(outstanding.map(({ nostrEventId }) => nostrEventId))];
  const batches = [];
  for (let offset = 0; offset < ids.length; offset += NOTE_COUNT_BATCH_SIZE) {
    batches.push(
      readCanonicalIndexBatch(ids.slice(offset, offset + NOTE_COUNT_BATCH_SIZE))
    );
  }
  const indexed = new Map(
    (await Promise.all(batches)).flatMap((batch) => [...batch])
  );
  const counts = { overdue: 0, notIndexed: 0, withinWindow: 0, unknown: 0 };
  for (const { nostrEventId, publishedAt } of outstanding) {
    const result = indexed.get(nostrEventId);
    if (result === null) counts.notIndexed += 1;
    else if (!result || +result.firstIndexedAt < +publishedAt - 60_000)
      counts.unknown += 1;
    else if (+now - +result.firstIndexedAt >= COLLECTION_TARGET_MS)
      counts.overdue += 1;
    else counts.withinWindow += 1;
  }
  return counts;
}

function readWeeklyQuality(now: Date) {
  const cutoff = new Date(+now - 14 * DAY_MS);
  return prisma.$queryRaw<
    Array<{
      detailed: boolean;
      total: number;
      conversationsCovered: number;
      supportCovered: number;
      bothCovered: number;
    }>
  >`
    WITH latest AS (
      SELECT DISTINCT ON ("userId", "startAt", "endAt", "isDetailed")
        "isDetailed" AS detailed, evidence
      FROM "AnalyticsWeeklyReview"
      WHERE "endAt" BETWEEN ${cutoff} AND ${now}
      ORDER BY "userId", "startAt", "endAt", "isDetailed", "checkedAt" DESC, id DESC
    ), coverage AS (
      SELECT detailed,
        CASE WHEN detailed THEN evidence #>> '{conversations,status}' ELSE evidence ->> 'conversations' END AS conversations,
        CASE WHEN detailed THEN evidence #>> '{support,status}' ELSE evidence ->> 'support' END AS support
      FROM latest
    )
    SELECT detailed, COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE conversations = 'covered')::int AS "conversationsCovered",
      COUNT(*) FILTER (WHERE support = 'covered')::int AS "supportCovered",
      COUNT(*) FILTER (WHERE conversations = 'covered' AND support = 'covered')::int AS "bothCovered"
    FROM coverage GROUP BY detailed ORDER BY detailed
  `;
}

export async function readAnalyticsQuality(now = new Date()) {
  const firstDay = new Date(+now - 6 * DAY_MS).toISOString().slice(0, 10);
  const lastDay = now.toISOString().slice(0, 10);
  const [vitals, preferences, collection, weeklyCoverage] = await Promise.all([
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
    readWeeklyQuality(now),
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
    weeklyCoverage,
    mobile: { LCP: mobile("LCP"), INP: mobile("INP") },
    preferences: preferences.map(({ rule, shownFirst, preferred, _count }) => ({
      rule,
      shownFirst,
      preferred,
      total: _count._all,
    })),
  };
}
