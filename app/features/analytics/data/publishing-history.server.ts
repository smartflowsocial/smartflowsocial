import { prisma } from "~/lib/prisma.server";

import type { ReviewWindow } from "../weekly-review";

import { canSaveAnalyticsHistory } from "./history-lock.server";

export async function savePublishingWeek(
  userId: string,
  pubkey: string,
  window: ReviewWindow,
  checkedAt: Date
) {
  const start = new Date(window.start * 1000);
  const end = new Date(window.end * 1000);
  await prisma.$transaction(async (tx) => {
    if (!(await canSaveAnalyticsHistory(tx, userId, start))) return;
    await tx.$executeRaw`
      WITH posts AS (
        SELECT "scheduledAtUtc", "publishedAt", "currentState"::text AS state
        FROM "Post" WHERE "userId" = ${userId}
          AND (("scheduledAtUtc" >= ${start} AND "scheduledAtUtc" < ${end})
            OR ("publishedAt" >= ${start} AND "publishedAt" < ${end}))
        UNION ALL
        SELECT "scheduledAtUtc", "publishedAt", "currentState"::text AS state
        FROM "LongFormPost" WHERE "userId" = ${userId}
          AND (("scheduledAtUtc" >= ${start} AND "scheduledAtUtc" < ${end})
            OR ("publishedAt" >= ${start} AND "publishedAt" < ${end}))
      ), totals AS (
        SELECT
          count(*) FILTER (WHERE "scheduledAtUtc" >= ${start} AND "scheduledAtUtc" < ${end}) AS scheduled,
          count(*) FILTER (WHERE state = 'PUBLISHED' AND "publishedAt" >= ${start} AND "publishedAt" < ${end}) AS published,
          count(*) FILTER (WHERE state = 'FAILED' AND "scheduledAtUtc" >= ${start} AND "scheduledAtUtc" < ${end}) AS failed
        FROM posts
      )
      INSERT INTO "AnalyticsPublishingWeek"
        ("userId", "pubkey", "startAt", "endAt", "timezone", "scheduled", "published", "failed", "checkedAt")
      SELECT ${userId}, ${pubkey}, ${start}, ${end}, ${window.timezone},
        scheduled::int, published::int, failed::int, ${checkedAt}
      FROM totals
      ON CONFLICT ("userId", "pubkey", "startAt", "endAt") DO UPDATE SET
        "scheduled" = EXCLUDED."scheduled", "published" = EXCLUDED."published",
        "failed" = EXCLUDED."failed", "checkedAt" = EXCLUDED."checkedAt"
      WHERE "AnalyticsPublishingWeek"."checkedAt" < EXCLUDED."checkedAt"
    `;
  });
}
