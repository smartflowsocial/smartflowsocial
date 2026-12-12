import { prisma } from "~/lib/prisma.server";

import type { Milestone } from "../milestones";

import type { getTrackedContent } from "./content-catalog.server";

export const queueCohortLimit = 300;

export function originalNoteQueue(
  userId: string,
  note: NonNullable<Awaited<ReturnType<typeof getTrackedContent>>>
) {
  const { post } = note;
  return note.kind === 1 &&
    post?.userId === userId &&
    post.currentState === "PUBLISHED" &&
    post.postKind === "POST" &&
    !post.repost &&
    !post.isQuotedPost &&
    post.queueType?.userId === userId
    ? post.queueType
    : null;
}

interface QueueCheckpoint {
  eventId: string;
  publishedAt: Date;
  contentExcerpt: string;
  hasWarning: boolean;
  capturedAt: Date | null;
  covered: boolean | null;
  counts: unknown;
}

export function readQueueCheckpoints(
  userId: string,
  pubkey: string,
  queueId: string,
  eventId: string,
  hours: Milestone["hours"]
) {
  return prisma.$queryRaw<QueueCheckpoint[]>`
    WITH queue_notes AS NOT MATERIALIZED (
      SELECT t."nostrEventId" AS "eventId", t."contentExcerpt",
        COALESCE(a."publishedAt", t."eventCreatedAt") AS "publishedAt",
        COALESCE(jsonb_path_exists(p."nostrEvent", '$.tags[*] ? (@[0] == "content-warning")'), false)
          OR COALESCE(jsonb_path_exists(p."signedEvent", '$.tags[*] ? (@[0] == "content-warning")'), false)
          AS "hasWarning",
        a."capturedAt", a.covered, a.counts, u."analyticsHistoryClearedAt"
      FROM "TrackedAuthorEvent" t
      JOIN "User" u ON u.id = t."userId"
      JOIN "Post" p ON p.id = t."postId" AND p."userId" = t."userId"
      JOIN "QueueType" q ON q.id = p."queueTypeId" AND q."userId" = t."userId"
      LEFT JOIN "AnalyticsContentCheckpoint" a
        ON a."userId" = t."userId" AND a.pubkey = ${pubkey}
        AND a."eventId" = t."nostrEventId" AND a.hours = ${hours}
        AND a.format IN ('text', 'image', 'link', 'video')
      WHERE t."userId" = ${userId} AND q.id = ${queueId} AND t.kind = 1
        AND p."currentState" = 'PUBLISHED' AND p."postKind" = 'POST'
        AND NOT p.repost AND NOT p."isQuotedPost"
    ), subject AS (
      SELECT * FROM queue_notes
      WHERE "eventId" = ${eventId} AND "publishedAt" IS NOT NULL
    ), peers AS (
      SELECT n.* FROM queue_notes n CROSS JOIN subject s
      WHERE n."publishedAt" < s."publishedAt"
        AND n."publishedAt" >= s."publishedAt" - INTERVAL '90 days'
        AND (n."analyticsHistoryClearedAt" IS NULL
          OR n."publishedAt" >= n."analyticsHistoryClearedAt")
      ORDER BY n."publishedAt" DESC, n."eventId" ASC
      LIMIT ${queueCohortLimit + 1}
    )
    SELECT "eventId", "contentExcerpt", "publishedAt", "hasWarning", "capturedAt", covered, counts FROM subject
    UNION ALL
    SELECT "eventId", "contentExcerpt", "publishedAt", "hasWarning", "capturedAt", covered, counts FROM peers
    ORDER BY "publishedAt" DESC, "eventId" ASC
  `;
}
