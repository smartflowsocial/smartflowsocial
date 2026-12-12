import { prisma } from "~/lib/prisma.server";

import { canSaveAnalyticsHistory } from "./history-lock.server";

function observationDay(time: Date) {
  const day = new Date(time);
  day.setUTCHours(0, 0, 0, 0);
  return day;
}

export async function saveFollowerObservation(
  userId: string,
  count: number,
  checkedAt: Date
) {
  const day = observationDay(checkedAt);
  await prisma.$transaction(async (tx) => {
    if (!(await canSaveAnalyticsHistory(tx, userId, checkedAt))) return;
    await tx.analyticsFollowerObservation.upsert({
      where: { userId_day: { userId, day } },
      create: { userId, day, count, checkedAt },
      update: {},
    });
    await tx.analyticsFollowerObservation.updateMany({
      where: { userId, day, checkedAt: { lt: checkedAt } },
      data: { count, checkedAt },
    });
  });
}

export function readFollowerObservations(
  userId: string,
  start: Date,
  end: Date
) {
  return prisma.analyticsFollowerObservation.findMany({
    where: {
      userId,
      day: { gte: observationDay(start), lte: observationDay(end) },
      checkedAt: { gte: start, lt: end },
    },
    orderBy: { day: "asc" },
    select: { count: true, checkedAt: true },
  });
}

export function readFollowerHistory(userId: string, end: Date) {
  return readFollowerObservations(
    userId,
    new Date(+end - 90 * 86_400_000),
    new Date(+end + 1)
  );
}
