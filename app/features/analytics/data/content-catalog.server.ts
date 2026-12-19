import { Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

import { CONTENT_PAGE_SIZE, type ContentFilters } from "../content-catalog";

import { protectCreatorHistorySources } from "./checkpoint-custody.server";
import { lockAnalyticsHistory } from "./history-lock.server";

export function getTrackedContent(userId: string, eventId: string) {
  return prisma.trackedAuthorEvent.findUnique({
    where: { userId_nostrEventId: { userId, nostrEventId: eventId } },
    include: {
      post: {
        select: {
          isRecyclable: true,
          userId: true,
          currentState: true,
          postKind: true,
          repost: true,
          isQuotedPost: true,
          queueType: { select: { id: true, name: true, userId: true } },
        },
      },
    },
  });
}

export function listTrackedContentPreviews(userId: string, eventIds: string[]) {
  return prisma.trackedAuthorEvent.findMany({
    where: { userId, nostrEventId: { in: eventIds } },
    select: { nostrEventId: true, kind: true, contentExcerpt: true },
  });
}

export function listContentQueues(userId: string) {
  return prisma.$queryRaw<Array<{ id: string; name: string }>>`
    WITH current_queues AS (
      SELECT id,name FROM "QueueType" WHERE "userId"=${userId}
    ), former_queues AS (
      SELECT DISTINCT ON (p."queueId") p."queueId" AS id,p."queueName" AS name
      FROM "AnalyticsQueuePublication" p LEFT JOIN current_queues q ON q.id=p."queueId"
      WHERE p."userId"=${userId} AND p."queueId" IS NOT NULL AND p."queueName" IS NOT NULL
        AND q.id IS NULL
      ORDER BY p."queueId",p."publishedAt" DESC,p."eventId"
    )
    SELECT * FROM current_queues UNION ALL SELECT * FROM former_queues ORDER BY name,id
  `;
}

const sortColumns = {
  replies: Prisma.sql`p."replyCount" DESC NULLS LAST,`,
  reactions: Prisma.sql`p."reactionCount" DESC NULLS LAST,`,
  reposts: Prisma.sql`p."repostCount" DESC NULLS LAST,`,
  sats: Prisma.sql`p."zapMsats" DESC NULLS LAST,`,
  oldest: Prisma.empty,
  newest: Prisma.empty,
};

export function listContentPage(
  userId: string,
  filters: ContentFilters,
  limit = CONTENT_PAGE_SIZE + 1,
  range: { start: Date; end: Date } | null = null
) {
  const search = filters.query
    ? `%${filters.query.replaceAll(/[\\%_]/g, (character) => `\\${character}`)}%`
    : null;
  const order = filters.sort === "oldest" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  return prisma.$queryRaw<
    Array<Prisma.TrackedAuthorEventGetPayload<object>>
  >(Prisma.sql`
    SELECT t.* FROM "TrackedAuthorEvent" t
    LEFT JOIN "PostPerformanceLatest" p
      ON p."userId" = t."userId" AND p."nostrEventId" = t."nostrEventId" AND NOT p."missingFromIndex"
    LEFT JOIN "Post" post ON post.id = t."postId" AND post."userId" = t."userId"
      ${
        filters.queue
          ? Prisma.sql`LEFT JOIN "AnalyticsQueuePublication" publication
        ON publication."userId"=t."userId" AND publication."eventId"=t."nostrEventId"`
          : Prisma.empty
      }
    WHERE t."userId" = ${userId}
      ${search ? Prisma.sql`AND t."contentExcerpt" ILIKE ${search}` : Prisma.empty}
      ${filters.format ? Prisma.sql`AND t.kind = ${filters.format === "note" ? 1 : 30023}` : Prisma.empty}
      ${
        filters.queue
          ? Prisma.sql`AND (CASE WHEN publication."eventId" IS NULL
        THEN post."queueTypeId" ELSE publication."queueId" END) = ${filters.queue}`
          : Prisma.empty
      }
      ${range ? Prisma.sql`AND t."eventCreatedAt" >= ${range.start} AND t."eventCreatedAt" < ${range.end}` : Prisma.empty}
    ORDER BY ${sortColumns[filters.sort]} t."eventCreatedAt" ${order} NULLS LAST, t.id ASC
    LIMIT ${limit} OFFSET ${(filters.page - 1) * CONTENT_PAGE_SIZE}
  `);
}

export function listContentAcks(userId: string, eventId: string) {
  return prisma.publishRelayAck.findMany({
    where: { userId, eventId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { relayUrl: true, status: true, receivedAt: true, createdAt: true },
    take: 200,
  });
}

export async function listRecentReuses(userId: string, eventIds: string[]) {
  if (!eventIds.length) return [];
  return prisma.$queryRaw<Array<{ eventId: string; publishedAt: Date }>>`
    SELECT source."nostrEventId" AS "eventId", MAX(copy."publishedAt") AS "publishedAt"
    FROM "Post" source
    JOIN "PostReuse" r ON r."sourceId" = source.id OR r."originalId" = source.id
    JOIN "Post" copy ON copy.id = r."copyId" AND copy."userId" = source."userId"
    WHERE source."userId" = ${userId} AND source."nostrEventId" IN (${Prisma.join(eventIds)})
      AND copy."currentState" = 'PUBLISHED' AND copy."publishedAt" IS NOT NULL
    GROUP BY source."nostrEventId"
  `;
}

export function linkAnalyticsDraft(
  userId: string,
  pubkey: string,
  draftId: string,
  sourceId: string,
  sourceKind: number,
  hours: number,
  metric: string,
  suggestionId?: string
) {
  return prisma.$transaction(async (tx) => {
    const observation =
      suggestionId && (await lockAnalyticsHistory(tx, userId))
        ? await tx.analyticsOpportunityObservation.findFirst({
            where: {
              id: suggestionId,
              userId,
              pubkey,
              sourceEventId: sourceId,
            },
            select: { id: true },
          })
        : null;
    const stored = await tx.analyticsFollowUp.upsert({
      where: { draftId },
      create: {
        draftId,
        userId,
        pubkey,
        sourceEventId: sourceId,
        goalHours: hours,
        goalMetric: metric,
        opportunityId: observation?.id,
      },
      update: {},
    });
    if (sourceKind === 1 && stored.sourceEventId === sourceId) {
      await protectCreatorHistorySources(tx, [stored.sourceEventId]);
    }
    return stored;
  });
}

export async function listAnalyticsFollowUps(userId: string, sourceId: string) {
  const links = await prisma.analyticsFollowUp.findMany({
    where: { userId, sourceEventId: sourceId, draft: { userId } },
    orderBy: { draft: { createdAt: "desc" } },
    select: {
      goalHours: true,
      goalMetric: true,
      draft: {
        select: {
          id: true,
          nostrEventId: true,
          publishedAt: true,
          currentState: true,
        },
      },
    },
    take: 20,
  });
  return links.map(({ draft, goalHours, goalMetric }) => ({
    ...draft,
    goalHours,
    goalMetric,
  }));
}
