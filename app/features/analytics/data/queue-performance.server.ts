import { prisma } from "~/lib/prisma.server";

export async function readQueuePerformance(
  userId: string,
  pubkey: string,
  start: Date,
  end: Date,
  now: Date
) {
  const rows = await prisma.$queryRaw<
    Array<{
      id: string;
      name: string;
      active: boolean;
      format: string | null;
      published: number;
      measured: number;
      interactions: number | null;
      reposts: number | null;
      scheduled: number;
      nextScheduled: Date | null;
    }>
  >`
    WITH eligible AS (
      SELECT DISTINCT ON (p."queueTypeId",p."nostrEventId")
        p."queueTypeId" AS queue, a.covered, a.counts, a.format
      FROM "Post" p
      JOIN "User" u ON u.id=p."userId"
      LEFT JOIN "AnalyticsContentCheckpoint" a
        ON a."userId"=p."userId" AND a.pubkey=${pubkey}
        AND a."eventId"=p."nostrEventId" AND a.hours=24
      WHERE p."userId"=${userId} AND p."queueTypeId" IS NOT NULL
        AND p."currentState"='PUBLISHED' AND p."postKind"='POST'
        AND NOT p.repost AND NOT p."isQuotedPost" AND p."nostrEventId" IS NOT NULL
        AND p."publishedAt">=${start} AND p."publishedAt"<${end}
        AND (u."analyticsHistoryClearedAt" IS NULL OR p."publishedAt">=u."analyticsHistoryClearedAt")
      ORDER BY p."queueTypeId",p."nostrEventId",p.id
    ), results AS (
      SELECT queue,format,count(*)::int AS published,count(*) FILTER (WHERE covered)::int AS measured,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY
          (counts->>'replies')::float8+(counts->>'reactions')::float8+(counts->>'reposts')::float8)
          FILTER (WHERE covered) AS interactions,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY (counts->>'reposts')::float8)
          FILTER (WHERE covered) AS reposts
      FROM eligible GROUP BY queue,format
    ), scheduled AS (
      SELECT queue,count(*)::int AS scheduled,min(slot) AS next
      FROM (
        SELECT "queueTypeId" AS queue,"scheduledAtUtc" AS slot FROM "Post"
        WHERE "userId"=${userId} AND "currentState"='SCHEDULED' AND "queueHoldStatus"='NONE'
        UNION ALL
        SELECT "queueTypeId" AS queue,"scheduledAtUtc" AS slot FROM "LongFormPost"
        WHERE "userId"=${userId} AND "currentState"='SCHEDULED' AND "queueHoldStatus"='NONE'
      ) inventory WHERE slot>=${now} GROUP BY queue
    )
    SELECT q.id,q.name,(q."isEnabled" AND q.status='ACTIVE') AS active,
      r.format,coalesce(r.published,0) AS published,coalesce(r.measured,0) AS measured,
      CASE WHEN r.measured>=10 THEN r.interactions END AS interactions,
      CASE WHEN r.measured>=10 THEN r.reposts END AS reposts,
      coalesce(s.scheduled,0) AS scheduled,s.next AS "nextScheduled"
    FROM "QueueType" q LEFT JOIN results r ON r.queue=q.id LEFT JOIN scheduled s ON s.queue=q.id
    WHERE q."userId"=${userId} AND (q.status<>'ARCHIVED' OR r.published>0)
    ORDER BY r.published DESC NULLS LAST,q.name,r.format NULLS LAST
  `;
  return rows.map(({ nextScheduled, ...row }) => ({
    ...row,
    nextScheduled: nextScheduled?.toISOString() ?? null,
  }));
}

export type QueuePerformanceRow = Awaited<
  ReturnType<typeof readQueuePerformance>
>[number];
