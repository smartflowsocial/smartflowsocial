import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

import { prisma } from "~/lib/prisma.server";

import { analyticsRange } from "../analytics-range.server";
import { summarizeFollowUp } from "../follow-up-outcomes";
import { quantile, type Milestone } from "../milestones";

import { checkpointCounts } from "./content-checkpoints.server";

const checkpoint = z.object({
  id: z.string(),
  created_at: z.int().nonnegative(),
  captured_at: z.iso.datetime({ offset: true }),
  format: z.string(),
  covered: z.boolean(),
  counts: checkpointCounts,
});

function measurement(value: unknown, hours: Milestone["hours"]): Milestone[] {
  const parsed = checkpoint.safeParse(value).data;
  if (!parsed) return [];
  const { counts, ...work } = parsed;
  return [{ ...work, ...counts, hours }];
}

const limit = 1000;

async function loadOpportunityFunnel(
  userId: string,
  pubkey: string,
  start: Date,
  end: Date
) {
  const [counts] = await prisma.$queryRaw<
    Array<{
      eligible: number;
      viewed: number;
      opened: number;
      started: number;
      scheduled: number;
      published: number;
      covered: number;
    }>
  >`
    WITH opportunities AS (
      SELECT * FROM "AnalyticsOpportunityObservation"
      WHERE "userId"=${userId} AND pubkey=${pubkey} AND "eligibleAt">=${start} AND "eligibleAt"<${end}
    ), measured AS (
      SELECT o.id, bool_or(d."currentState" IN ('SCHEDULED','PUBLISHING') OR EXISTS (
        SELECT 1 FROM "PostStateTransition" t WHERE t."postId"=d.id AND t."toState"='SCHEDULED'
      )) AS scheduled,
        bool_or(d."currentState"='PUBLISHED' AND d."publishedAt" IS NOT NULL AND d."nostrEventId" IS NOT NULL) AS published,
        bool_or(d."currentState"='PUBLISHED' AND d."publishedAt" IS NOT NULL AND c.covered) AS covered
      FROM opportunities o
      JOIN "AnalyticsFollowUp" l ON l."opportunityId"=o.id AND l."userId"=o."userId" AND l.pubkey=o.pubkey
        AND l."sourceEventId"=o."sourceEventId" AND l."goalHours" IN (1,24,168)
      JOIN "Post" d ON d.id=l."draftId" AND d."userId"=o."userId" AND d."createdAt">=o."eligibleAt"
      LEFT JOIN "AnalyticsContentCheckpoint" c ON c."userId"=o."userId" AND c.pubkey=o.pubkey
        AND c."eventId"=d."nostrEventId" AND c.hours=l."goalHours"
      GROUP BY o.id
    )
    SELECT count(*)::int AS eligible,
      count(o."viewedAt")::int AS viewed,
      count(o."openedAt")::int AS opened,
      count(m.id)::int AS started,
      count(*) FILTER (WHERE m.scheduled)::int AS scheduled,
      count(*) FILTER (WHERE m.published)::int AS published,
      count(*) FILTER (WHERE m.covered)::int AS covered
    FROM opportunities o LEFT JOIN measured m ON m.id=o.id
  `;
  return (
    counts ?? {
      eligible: 0,
      viewed: 0,
      opened: 0,
      started: 0,
      scheduled: 0,
      published: 0,
      covered: 0,
    }
  );
}

export async function loadFollowUpReport(
  userId: string,
  pubkey: string,
  timezone: string | null,
  search: URLSearchParams,
  now: Date
) {
  const picked = analyticsRange(timezone, search, now);
  const today = Temporal.Instant.fromEpochMilliseconds(+now)
    .toZonedDateTimeISO(picked.timezone)
    .toPlainDate();
  const range =
    search.has("from") || search.has("to")
      ? picked
      : analyticsRange(
          picked.timezone,
          new URLSearchParams({
            from: today.subtract({ days: 29 }).toString(),
            to: today.toString(),
          }),
          now
        );
  const end = new Date(Math.min(+range.end, +now));
  const [opportunities, rows] = await Promise.all([
    loadOpportunityFunnel(userId, pubkey, range.start, end),
    prisma.$queryRaw<
      Array<{
        id: string;
        sourceEventId: string;
        nostrEventId: string | null;
        currentState: string;
        createdAt: Date;
        goalHours: 1 | 24 | 168;
        goalMetric: string;
        scheduled: boolean;
        published: boolean;
        reused: boolean;
        original: unknown;
        result: unknown;
      }>
    >`
    SELECT d.id,l."sourceEventId",d."nostrEventId",d."currentState",d."createdAt",l."goalHours",l."goalMetric",
      (d."currentState" IN ('SCHEDULED','PUBLISHING') OR EXISTS (
        SELECT 1 FROM "PostStateTransition" t WHERE t."postId"=d.id AND t."toState"='SCHEDULED'
      )) AS scheduled,
      (d."currentState"='PUBLISHED' AND d."publishedAt" IS NOT NULL AND d."nostrEventId" IS NOT NULL) AS published,
      reuse."copyId" IS NOT NULL AS reused,
      CASE WHEN s."eventId" IS NOT NULL THEN jsonb_build_object('id',s."eventId",'created_at',extract(epoch FROM s."publishedAt")::bigint,
        'captured_at',s."capturedAt" AT TIME ZONE 'UTC','format',s.format,'covered',s.covered,'counts',s.counts) END AS original,
      CASE WHEN r."eventId" IS NOT NULL THEN jsonb_build_object('id',r."eventId",'created_at',extract(epoch FROM r."publishedAt")::bigint,
        'captured_at',r."capturedAt" AT TIME ZONE 'UTC','format',r.format,'covered',r.covered,'counts',r.counts) END AS result
    FROM "AnalyticsFollowUp" l JOIN "Post" d ON d.id=l."draftId" AND d."userId"=l."userId"
    JOIN "User" u ON u.id=l."userId"
    LEFT JOIN "PostReuse" reuse ON reuse."copyId"=d.id
    LEFT JOIN "AnalyticsContentCheckpoint" s ON s."userId"=l."userId" AND s.pubkey=${pubkey}
      AND s."eventId"=l."sourceEventId" AND s.hours=l."goalHours"
    LEFT JOIN "AnalyticsContentCheckpoint" r ON r."userId"=l."userId" AND r.pubkey=${pubkey}
      AND r."eventId"=d."nostrEventId" AND r.hours=l."goalHours"
    WHERE l."userId"=${userId} AND l."goalHours" IN (1,24,168)
      AND d."createdAt">=${range.start} AND d."createdAt"<${end}
      AND (u."analyticsHistoryClearedAt" IS NULL OR d."createdAt">=u."analyticsHistoryClearedAt")
      AND (l.pubkey=${pubkey} OR (l.pubkey IS NULL AND (s."eventId" IS NOT NULL OR r."eventId" IS NOT NULL)))
    ORDER BY d."createdAt" DESC,d.id LIMIT ${limit + 1}
  `,
  ]);
  const limited = rows.length > limit;
  const items = rows.slice(0, limit).map((row) => {
    const outcome = summarizeFollowUp(
      { ...row, currentState: row.published ? "PUBLISHED" : "DRAFT" },
      [
        ...measurement(row.original, row.goalHours),
        ...measurement(row.result, row.goalHours),
      ],
      row.sourceEventId
    );
    return {
      id: row.id,
      sourceEventId: row.sourceEventId,
      eventId: row.nostrEventId,
      createdAt: row.createdAt,
      scheduled: row.scheduled,
      published: row.published,
      reused: row.reused,
      ...outcome,
    };
  });
  const totals = {
    started: items.length,
    scheduled: 0,
    published: 0,
    covered: 0,
    comparable: 0,
  };
  const groups = new Map<
    string,
    { metric: string; hours: number; deltas: number[] }
  >();
  for (const item of items) {
    if (item.scheduled) totals.scheduled++;
    if (item.published) totals.published++;
    if (item.covered) totals.covered++;
    if (item.result === null || item.sourceResult === null) continue;
    totals.comparable++;
    const key = `${item.goalMetric}/${item.goalHours}`;
    const group = groups.get(key) ?? {
      metric: item.goalMetric,
      hours: item.goalHours,
      deltas: [],
    };
    group.deltas.push(item.result - item.sourceResult);
    groups.set(key, group);
  }
  const comparisons = [...groups.values()].map(({ metric, hours, deltas }) => {
    deltas.sort((a, b) => a - b);
    return {
      metric,
      hours,
      sample: deltas.length,
      higher: deltas.filter((delta) => delta > 0).length,
      lower: deltas.filter((delta) => delta < 0).length,
      median: deltas.length >= 5 ? quantile(deltas, 0.5) : null,
    };
  });
  return {
    from: range.from,
    to: range.to,
    timezone: range.timezone,
    error: range.error,
    limited,
    totals,
    opportunities,
    comparisons,
    items: items.slice(0, 25),
  };
}

export type FollowUpReport = Awaited<ReturnType<typeof loadFollowUpReport>>;
