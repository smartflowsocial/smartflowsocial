import { Prisma } from "@prisma/client";

import type { AuthorStream, DiscoveredEvent } from "~/features/nostrmash/parse";
import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import { convertToHex } from "~/lib/nostr-conversion";
import { prisma } from "~/lib/prisma.server";

import {
  recordCollectionInventory,
  recordFirstCanonicalTiming,
  recordSnapshotCheck,
  type CollectionInventoryState,
} from "../collection-metrics.server";
import { publishedEventId, publishedNoteExcerpt } from "../published-events";
import type { AnalyticsDirectory, ObservationInput, SyncState } from "../sweep";
import { recentAnalyticsInterest } from "../weekly-window.server";

import { canSaveAnalyticsHistory } from "./history-lock.server";

function observationData(row: ObservationInput) {
  return {
    userId: row.userId,
    nostrEventId: row.nostrEventId,
    postId: row.postId,
    reactionCount: row.reactionCount,
    replyCount: row.replyCount,
    repostCount: row.repostCount,
    zapCount: row.zapCount,
    zapMsats: row.zapMsats,
    countSource: row.countSource,
    sourceMeasuredAt: row.sourceMeasuredAt ?? null,
    projection: row.projection ?? null,
    missingFromIndex: row.missingFromIndex,
    checkedAt: row.checkedAt,
  };
}

async function saveFirstCanonicalTiming(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  row: ObservationInput,
  indexedAt: Date
) {
  const completedAt = new Date();
  if (indexedAt > completedAt) return;
  const oldest = recentPublicationStart(completedAt);
  const [timing] = await tx.$queryRaw<Array<{ publishedAt: Date }>>`
    WITH publication AS (
      SELECT "publishedAt" FROM "Post"
        WHERE id = ${row.postId} AND "userId" = ${row.userId}
          AND "nostrEventId" = ${row.nostrEventId} AND "currentState" = 'PUBLISHED'
          AND NOT repost AND "publishedAt" BETWEEN ${oldest} AND ${completedAt}
      UNION ALL
      SELECT "publishedAt" FROM "LongFormPost"
        WHERE "userId" = ${row.userId} AND "nostrEventId" = ${row.nostrEventId}
          AND "currentState" = 'PUBLISHED' AND "publishedAt" BETWEEN ${oldest} AND ${completedAt}
    ), first_publication AS (
      SELECT MIN("publishedAt") AS "publishedAt" FROM publication
    )
    UPDATE "TrackedAuthorEvent" t
    SET "firstIndexedAt" = ${indexedAt}, "firstCanonicalSnapshotAt" = ${completedAt}
    FROM first_publication p
    WHERE t."userId" = ${row.userId} AND t."nostrEventId" = ${row.nostrEventId}
      AND t."firstCanonicalSnapshotAt" IS NULL AND p."publishedAt" IS NOT NULL
      AND ${indexedAt} >= p."publishedAt" - interval '1 minute'
      AND NOT EXISTS (
        SELECT 1 FROM "PostPerformanceLatest" l
        WHERE l."userId" = t."userId" AND l."nostrEventId" = t."nostrEventId"
          AND l."countSource" = 'NOSTRMASH'
      )
    RETURNING p."publishedAt"
  `;
  return timing ? { ...timing, indexedAt, completedAt } : undefined;
}

export async function collectRecentPublicationInventory(
  userIds: string[],
  now: Date
) {
  recordCollectionInventory(await readRecentPublicationInventory(userIds, now));
}

export function recentPublicationStart(now: Date) {
  return new Date(+now - 48 * 3600_000);
}

function recentPublicationRows(userIds: string[], now: Date) {
  const oldest = recentPublicationStart(now);
  return Prisma.sql`
    WITH eligible AS (
      SELECT "userId", "nostrEventId", "publishedAt" FROM "Post"
        WHERE "userId" IN (${Prisma.join(userIds)}) AND "currentState" = 'PUBLISHED'
          AND NOT repost AND "publishedAt" BETWEEN ${oldest} AND ${now}
      UNION ALL
      SELECT "userId", "nostrEventId", "publishedAt" FROM "LongFormPost"
        WHERE "userId" IN (${Prisma.join(userIds)}) AND "currentState" = 'PUBLISHED'
          AND "publishedAt" BETWEEN ${oldest} AND ${now}
    ),
    publications AS (
      SELECT "userId", "nostrEventId", MIN("publishedAt") AS "publishedAt" FROM eligible
        WHERE "nostrEventId" ~ '^[0-9a-f]{64}$' GROUP BY "userId", "nostrEventId"
    ), results AS (
      SELECT p."nostrEventId", p."publishedAt", t."firstIndexedAt", t."firstCanonicalSnapshotAt",
        CASE
          WHEN l."countSource" = 'NOSTRMASH' THEN 'canonical'
          WHEN l."countSource" = 'NOSTR_CACHE' THEN 'cached'
          WHEN l."missingFromIndex" THEN 'index_miss'
          WHEN t."lastSnapshotAttemptAt" IS NULL THEN 'not_checked'
          ELSE 'unavailable'
        END AS state
      FROM publications p
      LEFT JOIN "TrackedAuthorEvent" t
        ON t."userId" = p."userId" AND t."nostrEventId" = p."nostrEventId"
      LEFT JOIN "PostPerformanceLatest" l
        ON l."userId" = p."userId" AND l."nostrEventId" = p."nostrEventId"
    )
  `;
}

export async function readRecentPublicationInventory(
  userIds: string[],
  now: Date,
  db: Pick<Prisma.TransactionClient, "$queryRaw"> = prisma
) {
  if (!userIds.length) return [];
  return db.$queryRaw<
    Array<{
      state: CollectionInventoryState;
      total: number;
      oldestAge: number;
      timed: number;
      matured: number;
      maturedOnTime: number;
      publishP95Seconds: number | null;
    }>
  >`
    ${recentPublicationRows(userIds, now)}
    SELECT state, COUNT(*)::int AS total,
    EXTRACT(EPOCH FROM (${now}::timestamp - MIN("publishedAt")))::float8 AS "oldestAge",
    COUNT(*) FILTER (
      WHERE "firstCanonicalSnapshotAt" >= "firstIndexedAt"
    )::int AS timed,
    COUNT(*) FILTER (
      WHERE "firstCanonicalSnapshotAt" >= "firstIndexedAt" AND "firstIndexedAt" <= ${now}::timestamp - interval '15 minutes'
    )::int AS matured,
    COUNT(*) FILTER (
      WHERE "firstCanonicalSnapshotAt" BETWEEN "firstIndexedAt" AND "firstIndexedAt" + interval '15 minutes'
        AND "firstIndexedAt" <= ${now}::timestamp - interval '15 minutes'
    )::int AS "maturedOnTime",
    percentile_cont(0.95) WITHIN GROUP (
      ORDER BY EXTRACT(EPOCH FROM ("firstCanonicalSnapshotAt" - "publishedAt"))::float8
    ) FILTER (WHERE "firstCanonicalSnapshotAt" >= "publishedAt") AS "publishP95Seconds"
    FROM results
    GROUP BY 1
  `;
}

export async function listRecentWithoutCanonicalSnapshot(
  userIds: string[],
  now: Date,
  limit: number,
  db: Pick<Prisma.TransactionClient, "$queryRaw"> = prisma
) {
  if (!userIds.length) return [];
  return db.$queryRaw<Array<{ nostrEventId: string; publishedAt: Date }>>`
    ${recentPublicationRows(userIds, now)}
    SELECT "nostrEventId", "publishedAt" FROM results WHERE state <> 'canonical'
    ORDER BY "publishedAt", "nostrEventId" LIMIT ${limit}
  `;
}

interface RecentPublication {
  userId: string;
  nostrEventId: string;
  postId: string | null;
  kind: number;
  eventCreatedAt: Date;
  content: string | null;
  caption: string | null;
  media: string | null;
}

export async function listRecentUncollectedPublications(
  now: Date,
  retryBefore: Date,
  limit: number
) {
  const oldest = new Date(+now - 3 * 3600_000);
  const eligibleAccount =
    currentDeployment().mode === "self-hosted"
      ? Prisma.sql`EXISTS (
          SELECT 1 FROM "User" u WHERE u.id = p."userId"
            AND u."analyticsRequestedAt" >= ${recentAnalyticsInterest(now)}
        )`
      : Prisma.sql`EXISTS (
          SELECT 1 FROM "Subscription" s LEFT JOIN "Plan" plan ON plan.id = s."planId"
          WHERE s."userId" = p."userId" AND s.status = 'ACTIVE'
            AND (s."currentPeriodEnd" IS NULL OR s."currentPeriodEnd" >= ${now} OR plan."enableLifetimeAccess")
        )`;
  return prisma.$queryRaw<RecentPublication[]>`
    WITH eligible AS (
      SELECT "userId", "nostrEventId", id AS "postId", 1 AS kind,
        "publishedAt" AS "eventCreatedAt", content, caption, "fileUrl"[1] AS media
      FROM "Post"
        WHERE "currentState" = 'PUBLISHED' AND NOT repost AND "publishedAt" BETWEEN ${oldest} AND ${now}
      UNION ALL
      SELECT "userId", "nostrEventId", NULL, 30023, "publishedAt", content, COALESCE(title, summary), NULL
      FROM "LongFormPost"
        WHERE "currentState" = 'PUBLISHED' AND "publishedAt" BETWEEN ${oldest} AND ${now}
    ),
    publications AS (
      SELECT DISTINCT ON ("userId", "nostrEventId") * FROM eligible
        WHERE "nostrEventId" ~ '^[0-9a-f]{64}$'
        ORDER BY "userId", "nostrEventId", "eventCreatedAt", "postId" NULLS LAST
    ),
    waiting AS (
      SELECT p.*, ROW_NUMBER() OVER (
        PARTITION BY p."userId" ORDER BY p."eventCreatedAt", p."nostrEventId"
      ) AS position
      FROM publications p
      LEFT JOIN "TrackedAuthorEvent" t
        ON t."userId" = p."userId" AND t."nostrEventId" = p."nostrEventId"
      LEFT JOIN "PostPerformanceLatest" l
        ON l."userId" = p."userId" AND l."nostrEventId" = p."nostrEventId"
      WHERE l."countSource" IS DISTINCT FROM 'NOSTRMASH'
        AND (t."lastSnapshotAttemptAt" IS NULL OR t."lastSnapshotAttemptAt" < ${retryBefore})
        AND ${eligibleAccount}
    )
    SELECT "userId", "nostrEventId", "postId", kind, "eventCreatedAt", content, caption, media
    FROM waiting WHERE position <= 2
    ORDER BY position, "eventCreatedAt", "nostrEventId"
    LIMIT ${limit}
  `;
}

export async function indexRecentPublications(rows: RecentPublication[]) {
  if (!rows.length) return;
  await prisma.trackedAuthorEvent.createMany({
    data: rows.map(
      ({
        userId,
        nostrEventId,
        postId,
        kind,
        eventCreatedAt,
        content,
        caption,
        media,
      }) => ({
        userId,
        nostrEventId,
        postId,
        kind,
        eventCreatedAt,
        contentExcerpt: publishedNoteExcerpt(
          kind === 30023 ? [caption, content] : [content, caption, media]
        ),
      })
    ),
    skipDuplicates: true,
  });
}

export function createAnalyticsDirectory(
  isCollectionActive: (userId: string) => Promise<boolean>
): AnalyticsDirectory {
  return {
    observeSnapshot: recordSnapshotCheck,
    async listCandidateUserIds() {
      if (currentDeployment().mode === "self-hosted") {
        const viewers = await prisma.user.findMany({
          where: {
            analyticsRequestedAt: { gte: recentAnalyticsInterest(new Date()) },
          },
          select: { id: true },
        });
        return viewers.map(({ id }) => id);
      }
      const rows = await prisma.subscription.findMany({
        where: { status: "ACTIVE" },
        select: { userId: true },
      });
      return [...new Set(rows.map((row) => row.userId))];
    },
    isCollectionActive,
    indexPublished: indexPublishedAuthorEvents,
    async pubkeyHex(userId) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { npub: true },
      });
      return convertToHex(user?.npub);
    },
    async postIdForEvent(userId, nostrEventId) {
      const post = await prisma.post.findFirst({
        where: { userId, nostrEventId },
        select: { id: true },
      });
      return post?.id ?? null;
    },
    async getSync(userId, stream) {
      const row = await prisma.authorEventSync.findUnique({
        where: { userId_stream: { userId, stream } },
      });
      if (!row) return null;
      const state: SyncState = {
        nextCursor: row.nextCursor,
        backfillComplete: row.backfillComplete,
        updatedAt: row.updatedAt.getTime(),
      };
      return state;
    },
    async saveSync(userId, stream: AuthorStream, state) {
      await prisma.authorEventSync.upsert({
        where: { userId_stream: { userId, stream } },
        create: {
          userId,
          stream,
          nextCursor: state.nextCursor,
          backfillComplete: state.backfillComplete,
        },
        update: {
          nextCursor: state.nextCursor,
          backfillComplete: state.backfillComplete,
        },
      });
    },
    async upsertTracked(row: {
      userId: string;
      event: DiscoveredEvent;
      postId: string | null;
    }) {
      await prisma.trackedAuthorEvent.upsert({
        where: {
          userId_nostrEventId: {
            userId: row.userId,
            nostrEventId: row.event.nostrEventId,
          },
        },
        create: {
          userId: row.userId,
          nostrEventId: row.event.nostrEventId,
          kind: row.event.kind,
          eventCreatedAt: row.event.eventCreatedAt,
          contentExcerpt: row.event.contentExcerpt,
          postId: row.postId,
        },
        update: {
          postId: row.postId,
          ...(row.event.contentExcerpt
            ? { contentExcerpt: row.event.contentExcerpt }
            : {}),
          ...(row.event.eventCreatedAt
            ? { eventCreatedAt: row.event.eventCreatedAt }
            : {}),
        },
      });
    },
    async oldestForSnapshot(userIds, limit, checkedBefore, prioritizeRecent) {
      if (userIds.length === 0 || limit <= 0) return [];
      const lastAttempt = Prisma.sql`GREATEST(t."lastSnapshotAttemptAt", l."checkedAt")`;
      const recentFirst = prioritizeRecent
        ? Prisma.sql`(l."reactionCount" IS NULL) DESC, t."eventCreatedAt" DESC NULLS LAST,`
        : Prisma.empty;
      return prisma.$queryRaw<
        Array<{ userId: string; nostrEventId: string; postId: string | null }>
      >(Prisma.sql`
        SELECT t."userId", t."nostrEventId", t."postId"
        FROM "TrackedAuthorEvent" t
        LEFT JOIN "PostPerformanceLatest" l
          ON l."userId" = t."userId" AND l."nostrEventId" = t."nostrEventId"
        WHERE t."userId" IN (${Prisma.join(userIds)})
          AND (${lastAttempt} IS NULL OR ${lastAttempt} < ${checkedBefore})
        ORDER BY ${recentFirst} ${lastAttempt} ASC NULLS FIRST, t."discoveredAt" ASC,
          t."eventCreatedAt" DESC NULLS LAST, t."id" ASC
        LIMIT ${limit}
      `);
    },
    async claimSnapshot(target, checkedAt, checkedBefore) {
      const { count } = await prisma.trackedAuthorEvent.updateMany({
        where: {
          userId: target.userId,
          nostrEventId: target.nostrEventId,
          OR: [
            { lastSnapshotAttemptAt: null },
            { lastSnapshotAttemptAt: { lt: checkedBefore } },
          ],
        },
        data: { lastSnapshotAttemptAt: checkedAt },
      });
      return count === 1;
    },
    async appendObservation(row) {
      const data = observationData(row);
      const timing = await prisma.$transaction(async (tx) => {
        if (!(await canSaveAnalyticsHistory(tx, row.userId, row.checkedAt)))
          return;
        const first =
          row.countSource === "NOSTRMASH" && row.firstIndexedAt
            ? await saveFirstCanonicalTiming(tx, row, row.firstIndexedAt)
            : undefined;
        await tx.postPerformanceObservation.create({ data });
        await tx.postPerformanceLatest.createMany({
          data,
          skipDuplicates: true,
        });
        // A slower check can finish after a more recent one. Keep both in
        // history while ensuring the latest row cannot move backwards.
        await tx.postPerformanceLatest.updateMany({
          where: {
            userId: row.userId,
            nostrEventId: row.nostrEventId,
            checkedAt: { lt: row.checkedAt },
            ...(row.missingFromIndex
              ? { missingFromIndex: true }
              : row.countSource === "NOSTR_CACHE"
                ? {
                    OR: [
                      { countSource: null },
                      { countSource: { not: "NOSTRMASH" } },
                    ],
                  }
                : {}),
          },
          data: {
            postId: data.postId,
            reactionCount: data.reactionCount,
            replyCount: data.replyCount,
            repostCount: data.repostCount,
            zapCount: data.zapCount,
            zapMsats: data.zapMsats,
            countSource: data.countSource,
            sourceMeasuredAt: data.sourceMeasuredAt,
            projection: data.projection,
            missingFromIndex: data.missingFromIndex,
            checkedAt: data.checkedAt,
          },
        });
        return first;
      });
      if (timing) recordFirstCanonicalTiming(timing);
    },
  };
}

export async function notesBackfillComplete(userId: string): Promise<boolean> {
  const row = await prisma.authorEventSync.findUnique({
    where: { userId_stream: { userId, stream: "notes" } },
    select: { backfillComplete: true },
  });
  return row?.backfillComplete ?? false;
}

export async function listTrackedAuthorEvents(userId: string) {
  return prisma.trackedAuthorEvent.findMany({
    where: { userId },
    orderBy: [
      { eventCreatedAt: { sort: "desc", nulls: "last" } },
      { discoveredAt: "desc" },
    ],
    take: 100,
  });
}

export async function listPerformanceLatest(
  userId: string,
  eventIds: string[]
) {
  if (eventIds.length === 0) return [];
  return prisma.postPerformanceLatest.findMany({
    where: { userId, nostrEventId: { in: eventIds } },
  });
}

const PUBLISHED_INDEX_LIMIT = 100;

/**
 * Catalog notes and articles already published in SmartFlow.
 * The page can list them even when the NostrMash author walk does not answer.
 */
export async function indexPublishedAuthorEvents(
  userId: string
): Promise<number> {
  const [posts, articles] = await Promise.all([
    prisma.post.findMany({
      where: { userId, currentState: "PUBLISHED", repost: false },
      orderBy: { publishedAt: "desc" },
      take: PUBLISHED_INDEX_LIMIT,
      select: {
        id: true,
        nostrEventId: true,
        nostrEvent: true,
        content: true,
        caption: true,
        fileUrl: true,
        publishedAt: true,
      },
    }),
    prisma.longFormPost.findMany({
      where: { userId, currentState: "PUBLISHED" },
      orderBy: { publishedAt: "desc" },
      take: PUBLISHED_INDEX_LIMIT,
      select: {
        id: true,
        nostrEventId: true,
        nostrEvent: true,
        title: true,
        summary: true,
        content: true,
        publishedAt: true,
      },
    }),
  ]);

  const seen = new Set<string>();
  const data: Array<{
    userId: string;
    nostrEventId: string;
    kind: number;
    eventCreatedAt: Date | null;
    contentExcerpt: string;
    postId: string | null;
  }> = [];
  for (const post of posts) {
    const nostrEventId = publishedEventId(post.nostrEventId, post.nostrEvent);
    if (!nostrEventId || seen.has(nostrEventId)) continue;
    seen.add(nostrEventId);
    data.push({
      userId,
      nostrEventId,
      kind: 1,
      eventCreatedAt: post.publishedAt,
      contentExcerpt: publishedNoteExcerpt([
        post.content,
        post.caption,
        post.fileUrl[0],
      ]),
      postId: post.id,
    });
  }
  for (const article of articles) {
    const nostrEventId = publishedEventId(
      article.nostrEventId,
      article.nostrEvent
    );
    if (!nostrEventId || seen.has(nostrEventId)) continue;
    seen.add(nostrEventId);
    data.push({
      userId,
      nostrEventId,
      kind: 30023,
      eventCreatedAt: article.publishedAt,
      contentExcerpt: publishedNoteExcerpt([
        article.title,
        article.summary,
        article.content,
      ]),
      postId: null,
    });
  }
  if (data.length === 0) return 0;
  await prisma.trackedAuthorEvent.createMany({ data, skipDuplicates: true });
  return data.length;
}

export async function listPerformanceObservations(
  userId: string,
  nostrEventId: string
) {
  return prisma.postPerformanceObservation.findMany({
    where: { userId, nostrEventId },
    orderBy: { checkedAt: "asc" },
    take: 500,
  });
}
