import { prisma } from "~/lib/prisma.server";

import { readContentPreviews } from "../content-preview.server";

import { decliningReuseComparison } from "./declining-reuses.server";
import {
  opportunityWindows,
  registerOpportunities,
} from "./opportunity-observation.server";

export async function loadContentOpportunities(
  userId: string,
  pubkey: string,
  now: Date,
  timezone: string | null
) {
  const cooldown = new Date(+now - 30 * 86_400_000);
  const { localWeek, seasonStart, seasonEnd } = opportunityWindows(
    timezone,
    now
  );
  const candidates = await prisma.$queryRaw<
    Array<{
      eventId: string;
      sourcePostId: string;
      seasonal: boolean;
      format: string;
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
        (a."publishedAt">=${seasonStart} AND a."publishedAt"<${seasonEnd}) AS seasonal,
        (a.counts->>'reposts')::int AS reposts
      FROM "AnalyticsContentCheckpoint" a
      JOIN "Post" p ON p."userId"=a."userId" AND p."nostrEventId"=a."eventId"
      LEFT JOIN "PostReuse" root ON root."copyId"=p.id
      WHERE a."userId"=${userId} AND a.pubkey=${pubkey} AND a.hours=24 AND a.covered
        AND a."publishedAt"<=${cooldown} AND a.format IN ('text','image','link','video')
        AND (a.counts->>'reposts')::int>=3
        AND p."currentState"='PUBLISHED' AND p."postKind"='POST' AND p."isRecyclable"
        AND NOT p.repost AND NOT p."isQuotedPost"
        AND (coalesce(p."signedEvent"->>'pubkey',p."nostrEvent"->>'pubkey')=a.pubkey
          OR (p."signedEvent" IS NULL AND p."nostrEvent" IS NULL))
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
        AND NOT EXISTS (
          SELECT 1 FROM "Post" share
          WHERE share."userId"=a."userId" AND share.repost AND share."currentState"='PUBLISHED'
            AND share."publishedAt">${cooldown}
            AND (share."repostOfPostId"=coalesce(root."originalId",p.id) OR EXISTS (
              SELECT 1 FROM "PostReuse" child
              WHERE child."originalId"=coalesce(root."originalId",p.id) AND child."copyId"=share."repostOfPostId"
            ))
        )
      ORDER BY seasonal DESC,a."publishedAt" DESC,a."eventId"
      LIMIT 100
    ), candidate_roots AS MATERIALIZED (
      SELECT DISTINCT original FROM eligible
    ), ${decliningReuseComparison(userId, pubkey)}, compared AS (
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
        AND NOT EXISTS (SELECT 1 FROM rested WHERE rested.original=e.original)
    ), best AS (
      SELECT DISTINCT ON (original) * FROM compared
      ORDER BY original,seasonal DESC,reposts-median DESC,"eventId"
    )
    SELECT b."eventId",b."publishedAt",b.original AS "sourcePostId",b.seasonal,b.format,
      b.reposts,b.median,b.peers,last_used.at AS "lastUsed"
    FROM best b
    CROSS JOIN LATERAL (
      SELECT max(copy."publishedAt") AS at
      FROM "PostReuse" r JOIN "Post" copy ON copy.id=r."copyId"
      WHERE r."originalId"=b.original AND copy."userId"=${userId}
        AND copy."currentState"='PUBLISHED'
    ) last_used
    ORDER BY b.seasonal DESC,b.reposts-b.median DESC,b."eventId" LIMIT 3
  `;
  const previews = await readContentPreviews(
    pubkey,
    candidates.map((candidate) => candidate.eventId)
  );
  const items = candidates.flatMap(
    ({ sourcePostId, seasonal, format, ...candidate }) => {
      const preview = previews[candidate.eventId];
      if (preview?.warning) return [];
      return [
        {
          ...candidate,
          sourcePostId,
          season: seasonal
            ? { start: seasonStart.toISOString(), end: seasonEnd.toISOString() }
            : null,
          publishedAt: candidate.publishedAt.toISOString(),
          lastUsed: candidate.lastUsed?.toISOString() ?? null,
          preview: preview ?? {
            caption: "",
            label: `Saved ${format === "image" ? "photo" : format} post`,
            thumbnail: null,
            warning: null,
          },
          needsReview: !preview,
        },
      ];
    }
  );
  const observation = await registerOpportunities(
    userId,
    pubkey,
    localWeek,
    now,
    items.map((item) => ({
      sourcePostId: item.sourcePostId,
      sourceEventId: item.eventId,
      rule: item.season ? "seasonal-reposts-v1" : "breakout-reposts-v1",
      evidence: {
        reposts: item.reposts,
        median: item.median,
        peers: item.peers,
        seasonStart: item.season?.start ?? null,
        seasonEnd: item.season?.end ?? null,
      },
    }))
  );
  return items.map(({ sourcePostId: _sourcePostId, ...item }) => ({
    ...item,
    observation: observation.get(item.eventId) ?? null,
  }));
}

export type ContentOpportunity = Awaited<
  ReturnType<typeof loadContentOpportunities>
>[number];
