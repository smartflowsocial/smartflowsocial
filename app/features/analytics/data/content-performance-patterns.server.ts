import { Temporal } from "@js-temporal/polyfill";

import { prisma } from "~/lib/prisma.server";

import { analyticsRange } from "../analytics-range.server";
import { readContentPerformancePattern } from "../content-performance-patterns";
import { readContentPreviews } from "../content-preview.server";

const sampleLimit = 300;

interface PatternScope {
  userId: string;
  pubkey: string;
  start: Date;
  end: Date;
  timezone: string;
}

interface PatternWork {
  eventId: string;
  publishedAt: Date;
  value: number;
  lastDay: string;
  format: string | null;
  median: number | null;
  quartile: number | null;
  peers: number | null;
  sampled: boolean;
}

function readFirstDayPatterns(scope: PatternScope, breakout: boolean) {
  return prisma.$queryRaw<PatternWork[]>`
    WITH eligible AS MATERIALIZED (
      SELECT a."eventId",a."publishedAt",a.format,
        (a.counts->>'replies')::int+(a.counts->>'reactions')::int+(a.counts->>'reposts')::int AS value
      FROM "AnalyticsContentCheckpoint" a
      WHERE a."userId"=${scope.userId} AND a.pubkey=${scope.pubkey} AND a.hours=24 AND a.covered
        AND a."publishedAt">=${scope.start} AND a."publishedAt"<${scope.end}
      ORDER BY a."publishedAt" DESC,a."eventId" LIMIT ${sampleLimit + 1}
    ), compared AS (
      SELECT work.*,peer.median,peer.quartile,peer.peers
      FROM (SELECT * FROM eligible ORDER BY "publishedAt" DESC,"eventId" LIMIT ${sampleLimit}) work
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS peers,percentile_cont(.5) WITHIN GROUP (ORDER BY value) AS median,
          percentile_cont(CASE WHEN ${breakout} THEN .75 ELSE .25 END) WITHIN GROUP (ORDER BY value) AS quartile
        FROM (
          SELECT (p.counts->>'replies')::int+(p.counts->>'reactions')::int+(p.counts->>'reposts')::int AS value
          FROM "AnalyticsContentCheckpoint" p
          WHERE p."userId"=${scope.userId} AND p.pubkey=${scope.pubkey} AND p.hours=24 AND p.covered
            AND p.format=work.format AND p."publishedAt"<work."publishedAt"
            AND p."publishedAt">=work."publishedAt"-interval '90 days'
        ) history
      ) peer
      WHERE peer.peers>=10 AND (
        (${breakout} AND work.value>peer.quartile AND work.value-peer.median>=3)
        OR (NOT ${breakout} AND work.value<peer.quartile AND peer.median-work.value>=3)
      )
    )
    SELECT "eventId","publishedAt",value,format,median,quartile,peers,
      '' AS "lastDay",(SELECT count(*)>${sampleLimit} FROM eligible) AS sampled
    FROM compared ORDER BY abs(value-median) DESC,"eventId" LIMIT 12
  `;
}

function readEvergreenPatterns(scope: PatternScope, today: string) {
  return prisma.$queryRaw<PatternWork[]>`
    WITH eligible AS MATERIALIZED (
      SELECT c."eventId",c."publishedAt",c.format,
        ((c."publishedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${scope.timezone})::date AS first_day
      FROM "AnalyticsContentCheckpoint" c
      WHERE c."userId"=${scope.userId} AND c.pubkey=${scope.pubkey} AND c.hours=24
        AND c."publishedAt">=${scope.start} AND c."publishedAt"<${scope.end}
        AND ((c."publishedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${scope.timezone})::date+35<=${today}::date
      ORDER BY c."publishedAt" DESC,c."eventId" LIMIT ${sampleLimit + 1}
    ), activity AS (
      SELECT c."eventId",c."publishedAt",c.format,c.first_day,days.day/7 AS week,
        count(d."startAt")::int AS covered,count(DISTINCT d.relays) AS local_scopes,
        min(d.relays::text) AS relay_scope,
        coalesce(sum(w.replies+w.reactions+w.reposts),0) AS total
      FROM (SELECT * FROM eligible ORDER BY "publishedAt" DESC,"eventId" LIMIT ${sampleLimit}) c CROSS JOIN generate_series(7,34) days(day)
      LEFT JOIN "AnalyticsWorkActivityDay" d
        ON d."userId"=${scope.userId} AND d.pubkey=${scope.pubkey} AND d.coverage='covered'
        AND cardinality(d.relays)>0
        AND d."startAt"=(((c.first_day+days.day)::timestamp AT TIME ZONE ${scope.timezone}) AT TIME ZONE 'UTC')
        AND d."endAt"=(((c.first_day+days.day+1)::timestamp AT TIME ZONE ${scope.timezone}) AT TIME ZONE 'UTC')
      LEFT JOIN "AnalyticsWorkActivity" w ON w."userId"=d."userId" AND w.pubkey=d.pubkey
        AND w."startAt"=d."startAt" AND w."endAt"=d."endAt" AND w."eventId"=c."eventId"
      GROUP BY c."eventId",c."publishedAt",c.format,c.first_day,days.day/7
    )
    SELECT "eventId","publishedAt",format,count(*) FILTER (WHERE total>0)::int AS value,
      (first_day+34)::text AS "lastDay",NULL::float8 AS median,NULL::float8 AS quartile,NULL::int AS peers,
      (SELECT count(*)>${sampleLimit} FROM eligible) AS sampled
    FROM activity
    GROUP BY "eventId","publishedAt",format,first_day
    HAVING sum(covered)=28 AND max(local_scopes)=1 AND count(DISTINCT relay_scope)=1
      AND count(*) FILTER (WHERE total>0)>=3
    ORDER BY value DESC,sum(total) DESC,"eventId" LIMIT 12
  `;
}

function readResurfacingPatterns(scope: PatternScope, today: string) {
  return prisma.$queryRaw<PatternWork[]>`
    WITH eligible AS MATERIALIZED (
      SELECT w."eventId",w."publishedAt",w."startAt",d.relays,
        ((w."startAt" AT TIME ZONE 'UTC') AT TIME ZONE ${scope.timezone})::date AS local_day,
        (w.replies+w.reactions+w.reposts)::int AS value
      FROM "AnalyticsWorkActivity" w JOIN "AnalyticsWorkActivityDay" d USING ("userId",pubkey,"startAt","endAt")
      WHERE w."userId"=${scope.userId} AND w.pubkey=${scope.pubkey}
        AND w."startAt">=${scope.start} AND w."startAt"<${scope.end}
        AND d.coverage='covered' AND d.timezone=${scope.timezone} AND cardinality(d.relays)>0
        AND ((w."startAt" AT TIME ZONE 'UTC') AT TIME ZONE ${scope.timezone})::date<${today}::date
        AND w.replies+w.reactions+w.reposts>0
      ORDER BY w."startAt" DESC,w."eventId" LIMIT ${sampleLimit + 1}
    ), renewed AS (
      SELECT DISTINCT ON (w."eventId") w."eventId",w."publishedAt",w.local_day,w.value
      FROM (SELECT * FROM eligible ORDER BY "startAt" DESC,"eventId" LIMIT ${sampleLimit}) w
      CROSS JOIN LATERAL (
        SELECT count(d."startAt") AS covered,count(*) FILTER (WHERE earlier.replies+earlier.reactions+earlier.reposts>0) AS engaged
        FROM generate_series(1,7) days(day)
        LEFT JOIN "AnalyticsWorkActivityDay" d ON d."userId"=${scope.userId} AND d.pubkey=${scope.pubkey}
          AND d.coverage='covered' AND d.relays=w.relays
          AND d."startAt"=(((w.local_day-days.day)::timestamp AT TIME ZONE ${scope.timezone}) AT TIME ZONE 'UTC')
          AND d."endAt"=(((w.local_day-days.day+1)::timestamp AT TIME ZONE ${scope.timezone}) AT TIME ZONE 'UTC')
        LEFT JOIN "AnalyticsWorkActivity" earlier ON earlier."userId"=d."userId" AND earlier.pubkey=d.pubkey
          AND earlier."startAt"=d."startAt" AND earlier."endAt"=d."endAt" AND earlier."eventId"=w."eventId"
      ) quiet
      WHERE quiet.covered=7 AND quiet.engaged=0 AND EXISTS (
        SELECT 1 FROM "AnalyticsWorkActivity" earlier
        WHERE earlier."userId"=${scope.userId} AND earlier.pubkey=${scope.pubkey}
          AND earlier."eventId"=w."eventId" AND earlier."endAt"<=
            (((w.local_day-7)::timestamp AT TIME ZONE ${scope.timezone}) AT TIME ZONE 'UTC')
          AND earlier.replies+earlier.reactions+earlier.reposts>0
      )
      ORDER BY w."eventId",w."startAt" DESC
    )
    SELECT "eventId","publishedAt",value,local_day::text AS "lastDay",NULL::text AS format,
      NULL::float8 AS median,NULL::float8 AS quartile,NULL::int AS peers,
      (SELECT count(*)>${sampleLimit} FROM eligible) AS sampled
    FROM renewed ORDER BY local_day DESC,value DESC,"eventId" LIMIT 12
  `;
}

export async function loadContentPerformancePatterns(
  userId: string,
  pubkey: string,
  timezone: string | null,
  search: URLSearchParams,
  now: Date
) {
  const pattern = readContentPerformancePattern(search.get("lens"));
  const current = analyticsRange(timezone, search, now);
  const localToday = Temporal.Instant.fromEpochMilliseconds(+now)
    .toZonedDateTimeISO(current.timezone)
    .toPlainDate();
  const range =
    search.has("from") || search.has("to") || search.has("period")
      ? current
      : analyticsRange(
          current.timezone,
          new URLSearchParams({
            from: localToday.subtract({ days: 90 }).toString(),
            to: localToday.subtract({ days: 1 }).toString(),
          }),
          now
        );
  const scope = {
    userId,
    pubkey,
    start: range.start,
    end: range.end,
    timezone: range.timezone,
  };
  const rows = range.error
    ? []
    : pattern === "evergreen"
      ? await readEvergreenPatterns(scope, localToday.toString())
      : pattern === "resurfacing"
        ? await readResurfacingPatterns(scope, localToday.toString())
        : await readFirstDayPatterns(scope, pattern === "breakout");
  const previews = await readContentPreviews(
    pubkey,
    rows.map((row) => row.eventId)
  );
  return {
    ...range,
    pattern,
    works: rows.map(({ sampled, ...row }) => ({
      ...row,
      publishedAt: row.publishedAt.toISOString(),
      preview: previews[row.eventId] ?? null,
      evidenceFrom: row.lastDay
        ? Temporal.PlainDate.from(row.lastDay)
            .subtract({ days: pattern === "evergreen" ? 27 : 7 })
            .toString()
        : null,
    })),
    sampled: rows.some((row) => row.sampled),
  };
}

export type ContentPerformancePatternsView = Awaited<
  ReturnType<typeof loadContentPerformancePatterns>
>;
