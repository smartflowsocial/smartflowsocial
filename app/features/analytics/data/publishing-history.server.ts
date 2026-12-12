import { Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

import {
  deliveryArchiveDelayMs,
  deliveryGraceMinutes,
} from "../publishing-delivery";
import type { ReviewWindow } from "../weekly-review";
import { weeklyDates } from "../weekly-window.server";

import { canSaveAnalyticsHistory } from "./history-lock.server";
import { collectDeliveryGroups } from "./publishing-delivery.server";

export const deliveryScopeMarginMs = 2 * 86_400_000;

export function savedPublishingDates(row: {
  startAt: Date;
  endAt: Date;
  timezone: string;
}) {
  return weeklyDates({
    start: +row.startAt / 1000,
    end: +row.endAt / 1000,
    timezone: row.timezone,
  });
}

export function listSavedDeliveryWeeks(args: {
  userId: string;
  pubkey: string;
  earliest: number;
  latest: number;
}) {
  return prisma.analyticsPublishingWeek.findMany({
    where: {
      userId: args.userId,
      pubkey: args.pubkey,
      startAt: {
        // A saved week keeps its original local bounds after a timezone change.
        gte: new Date(args.earliest * 1000 - deliveryScopeMarginMs),
        lte: new Date(args.latest * 1000 + deliveryScopeMarginMs),
      },
      queueDelivery: { not: Prisma.DbNull },
    },
    select: {
      startAt: true,
      endAt: true,
      timezone: true,
      queueDelivery: true,
    },
  });
}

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

    if (+checkedAt < +end + deliveryArchiveDelayMs) return;
    const saved = await tx.analyticsPublishingWeek.findMany({
      where: {
        userId,
        pubkey,
        startAt: {
          gte: new Date(+start - deliveryScopeMarginMs),
          lte: new Date(+start + deliveryScopeMarginMs),
        },
        queueDelivery: { not: Prisma.DbNull },
      },
      select: { startAt: true, endAt: true, timezone: true },
    });
    const { from } = weeklyDates(window);
    if (saved.some((row) => savedPublishingDates(row).from === from)) return;

    const groups = await collectDeliveryGroups(tx, {
      userId,
      start,
      end,
      now: checkedAt,
    });
    await tx.analyticsPublishingWeek.update({
      where: {
        userId_pubkey_startAt_endAt: {
          userId,
          pubkey,
          startAt: start,
          endAt: end,
        },
      },
      data: {
        queueDelivery: {
          version: 1,
          graceMinutes: deliveryGraceMinutes,
          capturedAt: checkedAt.toISOString(),
          groups: groups.map(({ id, name, counts }) => ({ id, name, counts })),
        },
      },
    });
  });
}
