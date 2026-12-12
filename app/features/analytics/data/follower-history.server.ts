import { prisma } from "~/lib/prisma.server";

import { canSaveAnalyticsHistory } from "./history-lock.server";

export async function saveFollowerObservation(
  userId: string,
  count: number,
  checkedAt: Date
) {
  const day = new Date(checkedAt);
  day.setUTCHours(0, 0, 0, 0);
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

export function readFollowerHistory(userId: string, end: Date) {
  return prisma.analyticsFollowerObservation.findMany({
    where: {
      userId,
      checkedAt: { lte: end, gte: new Date(end.getTime() - 90 * 86_400_000) },
    },
    orderBy: { day: "asc" },
    select: { count: true, checkedAt: true },
  });
}
