import { Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

import type {
  compareWeeklyParticipation,
  ParticipationLookback,
} from "../weekly-participation";
import type { ReviewWindow } from "../weekly-review";

import { canSaveAnalyticsHistory } from "./history-lock.server";

function scope(userId: string, pubkey: string, window: ReviewWindow) {
  return {
    userId,
    pubkey,
    startAt: new Date(window.start * 1000),
    endAt: new Date(window.end * 1000),
  };
}

export async function saveWeeklyParticipation(
  userId: string,
  pubkey: string,
  window: ReviewWindow,
  lookback: ParticipationLookback,
  counts: NonNullable<ReturnType<typeof compareWeeklyParticipation>>,
  checkedAt: Date
) {
  const { startAt, endAt } = scope(userId, pubkey, window);
  const { active, returning, firstObserved, daily, revisions } = counts;
  await prisma.$transaction(async (tx) => {
    if (!(await canSaveAnalyticsHistory(tx, userId, startAt))) return;
    await tx.$executeRaw`
    INSERT INTO "AnalyticsWeeklyParticipation" (
      "userId", "pubkey", "startAt", "endAt", "lookback", "active",
      "returning", "firstObserved", "daily", "revisions", "checkedAt"
    )
    VALUES (
      ${userId}, ${pubkey}, ${startAt}, ${endAt}, ${lookback}, ${active}, ${returning},
      ${firstObserved}, ARRAY[${Prisma.join(daily)}]::integer[],
      ARRAY[${Prisma.join(revisions)}]::text[], ${checkedAt}
    )
    ON CONFLICT ("userId", "pubkey", "startAt", "endAt", "lookback") DO UPDATE SET
      "active" = EXCLUDED."active", "returning" = EXCLUDED."returning",
      "firstObserved" = EXCLUDED."firstObserved", "daily" = EXCLUDED."daily",
      "revisions" = EXCLUDED."revisions", "checkedAt" = EXCLUDED."checkedAt"
    WHERE "AnalyticsWeeklyParticipation"."checkedAt" < EXCLUDED."checkedAt"
      AND "AnalyticsWeeklyParticipation"."revisions" IS DISTINCT FROM EXCLUDED."revisions";
    `;
  });
}

export function readWeeklyParticipation(
  userId: string,
  pubkey: string,
  window: ReviewWindow,
  lookback: ParticipationLookback
) {
  return prisma.analyticsWeeklyParticipation.findUnique({
    where: {
      userId_pubkey_startAt_endAt_lookback: {
        ...scope(userId, pubkey, window),
        lookback,
      },
    },
    select: {
      active: true,
      returning: true,
      firstObserved: true,
      daily: true,
      revisions: true,
      checkedAt: true,
    },
  });
}
