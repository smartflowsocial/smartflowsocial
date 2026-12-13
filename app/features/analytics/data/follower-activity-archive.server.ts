import { logWarning } from "~/lib/error-logger.server";
import { prisma } from "~/lib/prisma.server";

import {
  loadFollowerActivity,
  parseFollowerActivity,
  type FollowerActivityView,
} from "../follower-activity.server";
import type { ReviewWindow } from "../weekly-review";
import { weeklyWindow } from "../weekly-window.server";

import { canSaveAnalyticsHistory } from "./history-lock.server";

function keyFor(userId: string, pubkey: string, window: ReviewWindow) {
  return {
    userId,
    pubkey,
    timezone: window.timezone,
    windowEnd: new Date(window.end * 1000),
  };
}

async function saveSnapshot(
  key: ReturnType<typeof keyFor>,
  data: FollowerActivityView,
  now: Date
) {
  const observedAt = new Date(data.measured_at);
  if (
    data.end * 1000 !== +key.windowEnd ||
    +observedAt > +now + 5 * 60_000 ||
    !data.buckets.some(
      (bucket) => bucket.status === "covered" || bucket.status === "observed"
    )
  )
    return;
  await prisma.$transaction(async (tx) => {
    if (
      !(await canSaveAnalyticsHistory(
        tx,
        key.userId,
        new Date(data.start * 1000)
      ))
    )
      return;
    await tx.analyticsFollowerActivityArchive.upsert({
      where: { userId_pubkey_timezone_windowEnd: key },
      create: { ...key, observedAt, projection: data },
      update: {},
    });
  });
}

export async function captureFollowerActivitySnapshot(
  userId: string,
  pubkey: string,
  window: ReviewWindow,
  now: Date
) {
  const key = keyFor(userId, pubkey, window);
  const existing = await prisma.analyticsFollowerActivityArchive.findUnique({
    where: { userId_pubkey_timezone_windowEnd: key },
    select: { id: true },
  });
  if (existing) return;
  const data = await loadFollowerActivity(pubkey, window.timezone);
  if (data) await saveSnapshot(key, data, now);
}

const pickerRecord = { id: true, timezone: true, observedAt: true } as const;

export async function loadFollowerActivityArchive(
  userId: string,
  pubkey: string,
  timezone: string,
  snapshot: string | null,
  now: Date
) {
  const where = { userId, pubkey };
  const key = keyFor(userId, pubkey, weeklyWindow(timezone, now));
  const request = snapshot?.trim() ?? "";
  const live = request === "live";
  const [recent, saved] = await Promise.all([
    prisma.analyticsFollowerActivityArchive.findMany({
      where,
      orderBy: [{ observedAt: "desc" }, { id: "desc" }],
      take: 16,
      select: pickerRecord,
    }),
    live || (request && request.length > 64)
      ? null
      : request
        ? prisma.analyticsFollowerActivityArchive.findFirst({
            where: { ...where, id: request },
          })
        : prisma.analyticsFollowerActivityArchive.findUnique({
            where: { userId_pubkey_timezone_windowEnd: key },
          }),
  ]);
  const projection =
    saved && parseFollowerActivity(saved.projection, pubkey, saved.timezone);
  const data =
    (request && !live) || projection
      ? projection
      : await loadFollowerActivity(pubkey, timezone);
  if ((!request || live) && !projection && data) {
    await saveSnapshot(key, data, now).catch(() =>
      logWarning("Follower activity snapshot could not be saved", { userId })
    );
  }
  const older =
    request && saved
      ? await prisma.analyticsFollowerActivityArchive.findFirst({
          where: {
            ...where,
            OR: [
              { observedAt: { lt: saved.observedAt } },
              { observedAt: saved.observedAt, id: { lt: saved.id } },
            ],
          },
          orderBy: [{ observedAt: "desc" }, { id: "desc" }],
          select: { id: true },
        })
      : null;
  return {
    data,
    saved: Boolean(projection),
    request,
    recent:
      saved && !recent.some(({ id }) => id === saved.id)
        ? [
            ...recent,
            {
              id: saved.id,
              timezone: saved.timezone,
              observedAt: saved.observedAt,
            },
          ]
        : recent,
    older: older?.id ?? null,
  };
}

export type FollowerActivityArchiveView = Awaited<
  ReturnType<typeof loadFollowerActivityArchive>
>;
