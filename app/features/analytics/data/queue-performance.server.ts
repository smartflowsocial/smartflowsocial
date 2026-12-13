import { forecastRecurringQueueOpening } from "~/features/posts/scheduling/services/schedulers";
import { prisma } from "~/lib/prisma.server";

export async function readQueuePerformance(
  userId: string,
  pubkey: string,
  start: Date,
  end: Date,
  now: Date,
  timezone: string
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
      scheduleType: string | null;
      scheduleConfig: unknown;
      occupied: Date[];
      held: number;
      historicalName: string | null;
      legacy: number;
      recycled: number;
    }>
  >`
    WITH publications AS (
      SELECT f."eventId",f."queueId" AS queue,f."queueName" AS name,
        false AS inferred,f.recycled,f."publishedAt"
      FROM "AnalyticsQueuePublication" f
      WHERE f."userId"=${userId} AND f.kind=1 AND f."queueId" IS NOT NULL
        AND f."publishedAt">=${start} AND f."publishedAt"<${end}
    ), legacy AS (
      SELECT DISTINCT ON (p."nostrEventId")
        p."nostrEventId" AS "eventId",p."queueTypeId" AS queue,q.name,true AS inferred,
        EXISTS (SELECT 1 FROM "PostReuse" reuse WHERE reuse."copyId"=p.id) AS recycled,
        p."publishedAt"
      FROM "Post" p
      JOIN "User" u ON u.id=p."userId"
      JOIN "QueueType" q ON q.id=p."queueTypeId" AND q."userId"=p."userId"
      WHERE p."userId"=${userId} AND p."queueTypeId" IS NOT NULL
        AND p."currentState"='PUBLISHED' AND p."postKind"='POST'
        AND NOT p.repost AND NOT p."isQuotedPost" AND p."nostrEventId" IS NOT NULL
        AND p."publishedAt">=${start} AND p."publishedAt"<${end}
        AND (u."analyticsHistoryClearedAt" IS NULL OR p."publishedAt">=u."analyticsHistoryClearedAt")
        AND NOT EXISTS (SELECT 1 FROM "AnalyticsQueuePublication" f
          WHERE f."userId"=p."userId" AND f."eventId"=p."nostrEventId")
      ORDER BY p."nostrEventId",p."publishedAt" DESC,p.id
    ), eligible AS (
      SELECT p.*,a.covered,a.counts,a.format
      FROM (SELECT * FROM publications UNION ALL SELECT * FROM legacy) p
      LEFT JOIN "AnalyticsContentCheckpoint" a
        ON a."userId"=${userId} AND a.pubkey=${pubkey}
        AND a."eventId"=p."eventId" AND a.hours=24
    ), names AS (
      SELECT DISTINCT ON (queue) queue,name FROM publications
      ORDER BY queue,"publishedAt" DESC,"eventId"
    ), results AS (
      SELECT queue,format,count(*)::int AS published,count(*) FILTER (WHERE covered)::int AS measured,
        count(*) FILTER (WHERE inferred)::int AS legacy,
        count(*) FILTER (WHERE recycled)::int AS recycled,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY
          (counts->>'replies')::float8+(counts->>'reactions')::float8+(counts->>'reposts')::float8)
          FILTER (WHERE covered) AS interactions,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY (counts->>'reposts')::float8)
          FILTER (WHERE covered) AS reposts
      FROM eligible GROUP BY queue,format
    ), scheduled AS (
      SELECT queue,
        count(*) FILTER (WHERE occupied AND slot>=${now})::int AS scheduled,
        min(slot) FILTER (WHERE occupied AND slot>=${now}) AS next,
        count(*) FILTER (WHERE held)::int AS held,
        array_agg(slot) FILTER (WHERE occupied AND slot>=${now} AND slot<${new Date(+now + 8 * 86_400_000)}) AS occupied
      FROM (
        SELECT "queueTypeId" AS queue,"scheduledAtUtc" AS slot,
          "queueHoldStatus"='NONE' AND "currentState" IN ('SCHEDULED','PUBLISHING') AS occupied,
          "queueHoldStatus"<>'NONE' AND "currentState" IN ('DRAFT','SCHEDULED') AS held
        FROM "Post" WHERE "userId"=${userId} AND "currentState" IN ('DRAFT','SCHEDULED','PUBLISHING')
        UNION ALL
        SELECT "queueTypeId" AS queue,"scheduledAtUtc" AS slot,
          "queueHoldStatus"='NONE' AND "currentState" IN ('SCHEDULED','PUBLISHING') AS occupied,
          "queueHoldStatus"<>'NONE' AND "currentState" IN ('DRAFT','SCHEDULED') AS held
        FROM "LongFormPost" WHERE "userId"=${userId} AND "currentState" IN ('DRAFT','SCHEDULED','PUBLISHING')
      ) inventory WHERE queue IS NOT NULL GROUP BY queue
    )
    SELECT coalesce(q.id,r.queue) AS id,coalesce(q.name,n.name) AS name,
      coalesce(q."isEnabled" AND q.status='ACTIVE',false) AS active,n.name AS "historicalName",
      r.format,coalesce(r.published,0) AS published,coalesce(r.measured,0) AS measured,
      coalesce(r.legacy,0) AS legacy,coalesce(r.recycled,0) AS recycled,
      CASE WHEN r.measured>=10 THEN r.interactions END AS interactions,
      CASE WHEN r.measured>=10 THEN r.reposts END AS reposts,
      coalesce(s.scheduled,0) AS scheduled,s.next AS "nextScheduled",
      q."scheduleType",q."scheduleConfig",coalesce(s.held,0) AS held,
      coalesce(s.occupied,ARRAY[]::timestamp[]) AS occupied
    FROM (SELECT * FROM "QueueType" WHERE "userId"=${userId}) q
    FULL JOIN results r ON r.queue=q.id LEFT JOIN scheduled s ON s.queue=q.id
    LEFT JOIN names n ON n.queue=coalesce(q.id,r.queue)
    WHERE q.status<>'ARCHIVED' OR r.published>0
    ORDER BY r.published DESC NULLS LAST,q.name,r.format NULLS LAST
  `;
  const forecasts = new Map<
    string,
    ReturnType<typeof forecastRecurringQueueOpening>
  >();
  return rows.map(
    ({ nextScheduled, scheduleType, scheduleConfig, occupied, ...row }) => {
      if (row.active && !forecasts.has(row.id)) {
        forecasts.set(
          row.id,
          forecastRecurringQueueOpening({
            scheduleType,
            scheduleConfig,
            userTimezone: timezone,
            userId,
            now,
            occupied,
          })
        );
      }
      const forecast = forecasts.get(row.id);
      return {
        ...row,
        nextScheduled: nextScheduled?.toISOString() ?? null,
        opening: forecast?.next?.toISOString() ?? null,
        recurringSchedule: forecast != null,
      };
    }
  );
}

export type QueuePerformanceRow = Awaited<
  ReturnType<typeof readQueuePerformance>
>[number];
