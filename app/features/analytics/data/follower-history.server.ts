import type { Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

import { audienceObservationVersion } from "../audience-observation";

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

export async function saveAudienceObservation(
  userId: string,
  version: string,
  checkedAt: Date,
  observed: Prisma.InputJsonObject,
  qualified: Prisma.InputJsonObject
) {
  const day = observationDay(checkedAt);
  await prisma.$transaction(async (tx) => {
    if (!(await canSaveAnalyticsHistory(tx, userId, checkedAt))) return;
    await tx.analyticsAudienceObservation.upsert({
      where: { userId_version_day: { userId, version, day } },
      create: { userId, version, day, checkedAt, observed, qualified },
      update: {},
    });
    await tx.analyticsAudienceObservation.updateMany({
      where: { userId, version, day, checkedAt: { lt: checkedAt } },
      data: { checkedAt, observed, qualified },
    });
  });
}

// Account, series and requested dates bound the index range.
export function readAudienceObservations(
  userId: string,
  start: Date,
  end: Date
) {
  return prisma.analyticsAudienceObservation.findMany({
    where: {
      userId,
      version: audienceObservationVersion,
      day: { gte: observationDay(start), lte: observationDay(end) },
      checkedAt: { gte: start, lt: end },
    },
    orderBy: { day: "asc" },
    select: { checkedAt: true, observed: true, qualified: true },
  });
}

// Claim only the bounded oldest slice. An account deletion or another worker
// can hold a row lock without causing an unbounded walk through expired rows.
export async function pruneAudienceObservations(before: Date, limit: number) {
  const cutoffDay = before.toISOString().slice(0, 10);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL statement_timeout = '2s'`;
    await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
    return tx.$executeRaw`
      WITH candidates AS MATERIALIZED (
        SELECT "userId", "version", "day"
        FROM "AnalyticsAudienceObservation"
        WHERE "version" = ${audienceObservationVersion}
          AND "day" < ${cutoffDay}::date
        ORDER BY "day", "userId"
        LIMIT ${limit}
      ),
      claimed AS (
        SELECT observation."userId", observation."version", observation."day"
        FROM candidates
        JOIN "AnalyticsAudienceObservation" AS observation
          USING ("userId", "version", "day")
        FOR UPDATE OF observation SKIP LOCKED
      )
      DELETE FROM "AnalyticsAudienceObservation" AS observation
      USING claimed
      WHERE observation."userId" = claimed."userId"
        AND observation."version" = claimed."version"
        AND observation."day" = claimed."day"
    `;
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
