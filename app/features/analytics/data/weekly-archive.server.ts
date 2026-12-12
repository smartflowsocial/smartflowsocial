import type { Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

import { readWeeklyProvenance, weeklyCoverageStatus } from "../weekly-coverage";
import {
  weeklyTotals,
  type ReviewWindow,
  type WeeklyEvidence,
} from "../weekly-review";

export async function saveWeeklyArchive(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  userId: string,
  window: ReviewWindow,
  source: WeeklyEvidence,
  checkedAt: Date
) {
  if (source.conversations.count === null && source.support.count === null)
    return;
  const { conversations, support, replies, receipts, sats } = weeklyTotals(
    source,
    window
  );
  const weekStart = new Date(window.start * 1000);
  const weekEnd = new Date(window.end * 1000);
  const archivedSats = sats === null ? null : BigInt(sats);
  await tx.$executeRaw`
    WITH previous AS (
      SELECT * FROM "AnalyticsWeeklyArchive"
      WHERE "userId" = ${userId} AND "pubkey" = ${source.pubkey}
        AND "startAt" = ${weekStart} AND "endAt" = ${weekEnd}
    ), saved AS (
      INSERT INTO "AnalyticsWeeklyArchive" (
        "userId", "pubkey", "startAt", "endAt", "replyStatus", "supportStatus",
        "replies", "receipts", "sats", "sourceRevision", "checkedAt", "timezone", "provenance"
      )
      VALUES (${userId}, ${source.pubkey}, ${weekStart}, ${weekEnd}, ${conversations},
              ${support}, ${replies}, ${receipts}, ${archivedSats}, ${source.revision}, ${checkedAt},
              ${window.timezone}, ${source.provenance ? JSON.stringify(source.provenance) : null}::jsonb)
      ON CONFLICT ("userId", "pubkey", "startAt", "endAt") DO UPDATE SET
        "replyStatus" = EXCLUDED."replyStatus",
        "supportStatus" = EXCLUDED."supportStatus",
        "replies" = EXCLUDED."replies",
        "receipts" = EXCLUDED."receipts",
        "sats" = EXCLUDED."sats",
        "correctedAt" = CASE
          WHEN ("AnalyticsWeeklyArchive"."replies" IS NOT NULL AND "AnalyticsWeeklyArchive"."replies" <> EXCLUDED."replies")
            OR ("AnalyticsWeeklyArchive"."receipts" IS NOT NULL AND "AnalyticsWeeklyArchive"."receipts" <> EXCLUDED."receipts")
            OR ("AnalyticsWeeklyArchive"."sats" IS NOT NULL AND "AnalyticsWeeklyArchive"."sats" <> EXCLUDED."sats")
          THEN EXCLUDED."checkedAt" ELSE "AnalyticsWeeklyArchive"."correctedAt" END,
        "sourceRevision" = EXCLUDED."sourceRevision",
        "timezone" = COALESCE("AnalyticsWeeklyArchive"."timezone", EXCLUDED."timezone"),
        "provenance" = EXCLUDED."provenance",
        "checkedAt" = EXCLUDED."checkedAt"
      WHERE "AnalyticsWeeklyArchive"."checkedAt" < EXCLUDED."checkedAt"
        AND ("AnalyticsWeeklyArchive"."replyStatus" <> 'covered' OR EXCLUDED."replyStatus" = 'covered')
        AND ("AnalyticsWeeklyArchive"."supportStatus" <> 'covered' OR EXCLUDED."supportStatus" = 'covered')
        AND ("AnalyticsWeeklyArchive"."replies" IS NULL OR EXCLUDED."replies" IS NOT NULL)
        AND ("AnalyticsWeeklyArchive"."receipts" IS NULL OR EXCLUDED."receipts" IS NOT NULL)
      RETURNING *
    )
    INSERT INTO "AnalyticsHistoryCorrection" (
      "userId", "pubkey", "kind", "startAt", "endAt", "recordedAt", "previous", "revised"
    )
    SELECT n."userId", n.pubkey, 'weekly', n."startAt", n."endAt", n."correctedAt",
      jsonb_build_object('replies', o.replies, 'receipts', o.receipts, 'sats', o.sats::text,
        'replyStatus', o."replyStatus", 'supportStatus', o."supportStatus", 'sourceRevision', o."sourceRevision"),
      jsonb_build_object('replies', n.replies, 'receipts', n.receipts, 'sats', n.sats::text,
        'replyStatus', n."replyStatus", 'supportStatus', n."supportStatus", 'sourceRevision', n."sourceRevision")
    FROM saved n CROSS JOIN previous o
    WHERE n."correctedAt" IS NOT NULL AND n."correctedAt" IS DISTINCT FROM o."correctedAt"
  `;
}

export async function listWeeklyArchives(
  userId: string,
  pubkey: string,
  start: number,
  end: number
) {
  const rows = await prisma.analyticsWeeklyArchive.findMany({
    where: {
      userId,
      pubkey,
      startAt: { gte: new Date(start * 1000) },
      endAt: { lte: new Date(end * 1000) },
    },
    select: {
      startAt: true,
      endAt: true,
      replyStatus: true,
      supportStatus: true,
      replies: true,
      receipts: true,
      sats: true,
      checkedAt: true,
      provenance: true,
    },
  });
  return rows.flatMap((row) => {
    const conversations = weeklyCoverageStatus.safeParse(row.replyStatus).data;
    const support = weeklyCoverageStatus.safeParse(row.supportStatus).data;
    if (!conversations || !support) return [];
    return [
      {
        start: +row.startAt / 1000,
        end: +row.endAt / 1000,
        checkedAt: row.checkedAt.toISOString(),
        provenance: readWeeklyProvenance(
          row.provenance,
          conversations,
          support
        ),
        totals: {
          conversations,
          support,
          replies: row.replies,
          receipts: row.receipts,
          sats: row.sats === null ? null : Number(row.sats),
        },
      },
    ];
  });
}
