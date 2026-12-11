import { prisma } from "~/lib/prisma.server";

export async function saveFollowerObservation(
  userId: string,
  count: number,
  checkedAt: Date
) {
  const day = new Date(checkedAt);
  day.setUTCHours(0, 0, 0, 0);
  await prisma.analyticsFollowerObservation.upsert({
    where: { userId_day: { userId, day } },
    create: { userId, day, count, checkedAt },
    update: {},
  });
  await prisma.analyticsFollowerObservation.updateMany({
    where: { userId, day, checkedAt: { lt: checkedAt } },
    data: { count, checkedAt },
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

export function pruneFollowerHistory(before: Date) {
  return prisma.analyticsFollowerObservation.deleteMany({
    where: { day: { lt: before } },
  });
}
