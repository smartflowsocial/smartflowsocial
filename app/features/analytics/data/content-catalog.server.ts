import { Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

import { CONTENT_PAGE_SIZE, type ContentFilters } from "../content-catalog";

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
  return prisma.queueType.findMany({
    where: { userId },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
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
    WHERE t."userId" = ${userId}
      ${search ? Prisma.sql`AND t."contentExcerpt" ILIKE ${search}` : Prisma.empty}
      ${filters.format ? Prisma.sql`AND t.kind = ${filters.format === "note" ? 1 : 30023}` : Prisma.empty}
      ${filters.queue ? Prisma.sql`AND post."queueTypeId" = ${filters.queue}` : Prisma.empty}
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
  draftId: string,
  sourceId: string,
  hours: number,
  metric: string
) {
  return prisma.analyticsFollowUp.upsert({
    where: { draftId },
    create: {
      draftId,
      userId,
      sourceEventId: sourceId,
      goalHours: hours,
      goalMetric: metric,
    },
    update: {},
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
