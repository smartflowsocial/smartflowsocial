import { prisma } from "~/lib/prisma.server";

import type { MilestoneMetric } from "../milestones";

import { lockAnalyticsHistory } from "./history-lock.server";

interface CalendarCapture {
  captured_at: string;
  days: Array<{
    start: number;
    end: number;
    count: number | null;
    status: string;
    targets: number;
  }>;
}

export async function claimEngagementHistory(
  userId: string,
  now: Date,
  lease: Date
) {
  const { count } = await prisma.user.updateMany({
    where: {
      id: userId,
      deletionStartedAt: null,
      OR: [
        { analyticsEngagementNextCheckAt: null },
        { analyticsEngagementNextCheckAt: { lte: now } },
      ],
    },
    data: { analyticsEngagementNextCheckAt: lease },
  });
  return count > 0;
}

export function finishEngagementHistory(
  userId: string,
  lease: Date,
  next: Date
) {
  return prisma.user.updateMany({
    where: { id: userId, analyticsEngagementNextCheckAt: lease },
    data: { analyticsEngagementNextCheckAt: next },
  });
}

export async function saveEngagementDays(
  userId: string,
  pubkey: string,
  metric: MilestoneMetric,
  timezone: string,
  capture: CalendarCapture
) {
  const measured = capture.days.filter((day) => day.count !== null);
  if (!measured.length) return;
  await prisma.$transaction(async (tx) => {
    const account = await lockAnalyticsHistory(tx, userId);
    if (!account) return;
    const floor = Number(account.analyticsHistoryClearedAt);
    const days = measured
      .filter((day) => day.start * 1000 >= floor)
      .map((day) => ({
        startAt: new Date(day.start * 1000).toISOString(),
        endAt: new Date(day.end * 1000).toISOString(),
        covered: day.status === "covered",
        count: day.count,
        targets: day.targets,
      }));
    if (!days.length) return;
    await tx.$executeRaw`
      INSERT INTO "AnalyticsEngagementDay" AS saved (
        "userId", "pubkey", "metric", "startAt", "endAt", "timezone",
        "covered", "count", "targets", "capturedAt"
      )
      SELECT ${userId}, ${pubkey}, ${metric},
        day."startAt" AT TIME ZONE 'UTC', day."endAt" AT TIME ZONE 'UTC', ${timezone},
        day.covered, day.count, day.targets, ${new Date(capture.captured_at)}
      FROM jsonb_to_recordset(${JSON.stringify(days)}::jsonb) AS day(
        "startAt" timestamptz, "endAt" timestamptz, covered bool, count bigint, targets int
      )
      ON CONFLICT ("userId", "pubkey", "metric", "startAt", "endAt") DO UPDATE SET
        "correctedAt" = CASE
          WHEN saved.count <> EXCLUDED.count OR saved.targets <> EXCLUDED.targets
            THEN EXCLUDED."capturedAt" ELSE saved."correctedAt" END,
        "covered" = EXCLUDED.covered,
        "count" = EXCLUDED.count,
        "targets" = EXCLUDED.targets,
        "capturedAt" = EXCLUDED."capturedAt"
      WHERE saved."capturedAt" < EXCLUDED."capturedAt"
        AND (NOT saved.covered OR EXCLUDED.covered)
    `;
  });
}

export function readEngagementDays(
  userId: string,
  pubkey: string,
  metric: MilestoneMetric,
  startAt: Date,
  endAt: Date
) {
  return prisma.analyticsEngagementDay.findMany({
    where: {
      userId,
      pubkey,
      metric,
      startAt: { gte: startAt },
      endAt: { lte: endAt },
    },
    select: {
      startAt: true,
      endAt: true,
      covered: true,
      count: true,
      targets: true,
      capturedAt: true,
      correctedAt: true,
    },
  });
}
