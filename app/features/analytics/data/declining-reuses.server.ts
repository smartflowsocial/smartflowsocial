import { Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

// candidate_roots limits this comparison to the requested set of lineages.
export function decliningReuseComparison(userId: string, pubkey: string) {
  return Prisma.sql`
    reuse_editions AS MATERIALIZED (
      SELECT roots.original,edition.*
      FROM candidate_roots roots
      CROSS JOIN LATERAL (
        SELECT p.id,p."nostrEventId",p."publishedAt",p.id<>roots.original AS reused
        FROM (
          SELECT roots.original AS id
          UNION ALL
          SELECT r."copyId" FROM "PostReuse" r WHERE r."originalId"=roots.original
        ) lineage
        JOIN "Post" p ON p.id=lineage.id AND p."userId"=${userId}
        WHERE p."currentState"='PUBLISHED' AND p."publishedAt" IS NOT NULL AND p."postKind"='POST'
          AND NOT p.repost AND NOT p."isQuotedPost"
        ORDER BY p."publishedAt" DESC,p.id LIMIT 3
      ) edition
    ), reuse_checkpoints AS (
      SELECT d.original, max(d."publishedAt") AS last_published,min(c.format) AS format,
        array_agg(d."nostrEventId" ORDER BY d."publishedAt" DESC,d.id) AS events,
        array_agg(extract(epoch FROM d."publishedAt")::float8 ORDER BY d."publishedAt" DESC,d.id) AS dates,
        array_agg((c.counts->>'reposts')::int ORDER BY d."publishedAt" DESC,d.id) AS reposts,
        array_agg(d.reused ORDER BY d."publishedAt" DESC,d.id) AS editions
      FROM reuse_editions d
      LEFT JOIN "AnalyticsContentCheckpoint" c ON c."userId"=${userId} AND c.pubkey=${pubkey}
        AND c."eventId"=d."nostrEventId" AND c.hours=24 AND c.covered
      GROUP BY d.original HAVING count(c."eventId")=3 AND count(DISTINCT c.format)=1
    ), rested AS (
      SELECT c.original,c.events,c.dates,c.reposts,baseline.lower,baseline.peers
      FROM reuse_checkpoints c CROSS JOIN LATERAL (
        SELECT count(*)::int AS peers,percentile_cont(.25) WITHIN GROUP (ORDER BY (p.counts->>'reposts')::float8) AS lower
        FROM "AnalyticsContentCheckpoint" p
        WHERE p."userId"=${userId} AND p.pubkey=${pubkey} AND p.hours=24 AND p.covered AND p.format=c.format
          AND p."publishedAt"<c.last_published AND p."publishedAt">=c.last_published-interval '90 days'
          AND NOT (p."eventId"=ANY(c.events))
      ) baseline
      WHERE c.editions[1] AND c.editions[2]
        AND c.dates[1]>c.dates[2] AND c.dates[2]>c.dates[3]
        AND c.reposts[1]<c.reposts[2] AND c.reposts[2]<c.reposts[3]
        AND baseline.peers>=10 AND c.reposts[1]<baseline.lower
    )`;
}

export async function loadDecliningReuses(userId: string, pubkey: string) {
  const rows = await prisma.$queryRaw<
    Array<{
      events: string[];
      dates: number[];
      reposts: number[];
      lower: number;
      peers: number;
    }>
  >`
    WITH candidate_roots AS MATERIALIZED (
      SELECT r."originalId" AS original
      FROM "PostReuse" r JOIN "Post" copy ON copy.id=r."copyId" AND copy."userId"=${userId}
      WHERE copy."currentState"='PUBLISHED' AND copy."publishedAt" IS NOT NULL
      GROUP BY r."originalId"
      HAVING count(*)>=2
      ORDER BY max(copy."publishedAt") DESC,r."originalId" LIMIT 100
    ), ${decliningReuseComparison(userId, pubkey)}
    SELECT events,dates,reposts,lower,peers FROM rested ORDER BY dates[1] DESC,original
  `;
  return rows.map(({ events, dates, reposts, lower, peers }) => ({
    events,
    lower,
    peers,
    editions: events
      .map((event, index) => ({
        event,
        date: new Date(dates[index]! * 1000).toISOString(),
        reposts: reposts[index]!,
      }))
      .reverse(),
  }));
}

export type DecliningReuse = Awaited<
  ReturnType<typeof loadDecliningReuses>
>[number];
