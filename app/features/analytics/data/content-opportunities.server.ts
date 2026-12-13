import { prisma } from "~/lib/prisma.server";

import { readContentPreviews } from "../content-preview.server";

export async function loadContentOpportunities(
  userId: string,
  pubkey: string,
  now: Date
) {
  const cooldown = new Date(+now - 30 * 86_400_000);
  const candidates = await prisma.$queryRaw<
    Array<{
      eventId: string;
      publishedAt: Date;
      lastUsed: Date | null;
      reposts: number;
      median: number;
      peers: number;
    }>
  >`
    WITH eligible AS MATERIALIZED (
      SELECT p.id,a."eventId",a."publishedAt",a.format,
        coalesce(root."originalId",p.id) AS original,
        (a.counts->>'reposts')::int AS reposts
      FROM "AnalyticsContentCheckpoint" a
      JOIN "Post" p ON p."userId"=a."userId" AND p."nostrEventId"=a."eventId"
      LEFT JOIN "PostReuse" root ON root."copyId"=p.id
      WHERE a."userId"=${userId} AND a.pubkey=${pubkey} AND a.hours=24 AND a.covered
        AND a."publishedAt"<=${cooldown} AND a.format IN ('text','image','link','video')
        AND (a.counts->>'reposts')::int>=3
        AND p."currentState"='PUBLISHED' AND p."postKind"='POST' AND p."isRecyclable"
        AND NOT p.repost AND NOT p."isQuotedPost"
        AND NOT EXISTS (
          SELECT 1 FROM "AnalyticsOpportunityPreference" preference
          WHERE preference."userId"=a."userId" AND preference.pubkey=a.pubkey
            AND preference."sourcePostId"=coalesce(root."originalId",p.id)
            AND (preference."hiddenUntil" IS NULL OR preference."hiddenUntil">${now})
        )
        AND NOT EXISTS (
          SELECT 1 FROM "PostReuse" r JOIN "Post" copy ON copy.id=r."copyId"
          WHERE r."originalId"=coalesce(root."originalId",p.id) AND copy."userId"=a."userId"
            AND (copy."currentState" IN ('DRAFT','SCHEDULED','PUBLISHING')
              OR copy."queueHoldStatus"<>'NONE' OR copy."publishedAt">${cooldown})
        )
      ORDER BY a."publishedAt" DESC,a."eventId"
      LIMIT 100
    ), compared AS (
      SELECT e.*,prior.median,prior.upper,prior.peers
      FROM eligible e
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS peers,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY (a.counts->>'reposts')::float8) AS median,
          percentile_cont(0.75) WITHIN GROUP (ORDER BY (a.counts->>'reposts')::float8) AS upper
        FROM "AnalyticsContentCheckpoint" a
        WHERE a."userId"=${userId} AND a.pubkey=${pubkey} AND a.hours=24 AND a.covered
          AND a.format=e.format AND a."publishedAt"<e."publishedAt"
          AND a."publishedAt">=e."publishedAt"-interval '90 days'
      ) prior
      WHERE prior.peers>=10 AND e.reposts>prior.upper AND e.reposts-prior.median>=3
    ), best AS (
      SELECT DISTINCT ON (original) * FROM compared
      ORDER BY original,reposts-median DESC,"eventId"
    )
    SELECT b."eventId",b."publishedAt",b.reposts,b.median,b.peers,last_used.at AS "lastUsed"
    FROM best b
    CROSS JOIN LATERAL (
      SELECT max(copy."publishedAt") AS at
      FROM "PostReuse" r JOIN "Post" copy ON copy.id=r."copyId"
      WHERE r."originalId"=b.original AND copy."userId"=${userId}
        AND copy."currentState"='PUBLISHED'
    ) last_used
    ORDER BY b.reposts-b.median DESC,b."eventId" LIMIT 3
  `;
  const previews = await readContentPreviews(
    pubkey,
    candidates.map((candidate) => candidate.eventId)
  );
  return candidates.flatMap((candidate) => {
    const preview = previews[candidate.eventId];
    if (!preview || preview.warning) return [];
    return [
      {
        ...candidate,
        publishedAt: candidate.publishedAt.toISOString(),
        lastUsed: candidate.lastUsed?.toISOString() ?? null,
        preview,
      },
    ];
  });
}

export type ContentOpportunity = Awaited<
  ReturnType<typeof loadContentOpportunities>
>[number];
