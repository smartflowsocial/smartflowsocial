import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { logWarning } from "~/lib/error-logger.server";
import { prisma } from "~/lib/prisma.server";

import { readContentPreviews } from "./content-preview.server";
import { canSaveAnalyticsHistory } from "./data/history-lock.server";
import {
  hasWorkActivityWeek,
  saveWorkActivityDays,
} from "./data/work-activity.server";
import {
  comparablePerformance,
  performanceMetrics,
  performanceSchema,
  performanceValue,
  type PerformanceMetric,
} from "./weekly-performance";
import type { ReviewWindow } from "./weekly-review";
import { weeklyWindow } from "./weekly-window.server";
import { readWorkActivityDays } from "./work-activity";

interface AccountScope {
  pubkey: string;
  paid: boolean;
}

function scope(userId: string, account: AccountScope, window: ReviewWindow) {
  return {
    userId,
    pubkey: account.pubkey,
    startAt: new Date(window.start * 1000),
    endAt: new Date(window.end * 1000),
    detailed: account.paid,
  };
}

function parsePerformance(
  value: unknown,
  pubkey: string,
  window: ReviewWindow
) {
  const result = performanceSchema.safeParse(value).data;
  if (
    !result ||
    result.pubkey !== pubkey ||
    Date.parse(result.measured_at) < window.end * 1000
  )
    return null;
  if (
    result.days.some(
      (day, i) =>
        day.start !== window.days[i]?.startsAt ||
        day.end !== (window.days[i + 1]?.startsAt ?? window.end) ||
        (day.coverage === "covered" &&
          (!result.relays?.length ||
            [day.posts, day.replies, day.reactions, day.reposts].includes(
              null
            ))) ||
        (day.interactions !== null &&
          day.interactions !==
            (day.replies ?? 0) + (day.reactions ?? 0) + (day.reposts ?? 0))
    )
  )
    return null;
  if (
    result.leaders.some(
      (work) =>
        work.value !== work[work.metric] ||
        work.interactions !== work.replies + work.reactions + work.reposts
    )
  )
    return null;
  return result;
}

async function readPerformance(
  userId: string,
  account: AccountScope,
  window: ReviewWindow
) {
  const record = await prisma.analyticsPerformanceWeek.findUnique({
    where: {
      userId_pubkey_startAt_endAt_detailed: scope(userId, account, window),
    },
    select: { timezone: true, projection: true },
  });
  return record?.timezone === window.timezone
    ? parsePerformance(record.projection, account.pubkey, window)
    : null;
}

export async function collectWeeklyPerformance(
  userId: string,
  account: AccountScope,
  window: ReviewWindow,
  timeoutMs: number,
  includeWorkDays = false
) {
  const query = new URLSearchParams({ limit: account.paid ? "6" : "1" });
  if (account.paid && includeWorkDays) query.set("work_days", "true");
  for (const bound of [...window.days.map((day) => day.startsAt), window.end])
    query.append("boundary", String(bound));
  const response = await nostrmashRequest(
    `/api/v1/authors/${account.pubkey}/analytics/performance-week?${query}`,
    { timeoutMs }
  );
  const measured = parsePerformance(
    response?.status === 200 ? response.body : null,
    account.pubkey,
    window
  );
  if (!measured || measured.days.every((day) => day.coverage === "unavailable"))
    return;
  const key = scope(userId, account, window);
  const days =
    account.paid && includeWorkDays
      ? readWorkActivityDays(response?.body, measured.days)
      : [];
  await prisma.$transaction(async (tx) => {
    if (!(await canSaveAnalyticsHistory(tx, userId, key.startAt))) return;
    const checkedAt = new Date(measured.measured_at);
    await saveWorkActivityDays(
      tx,
      { userId, pubkey: account.pubkey },
      window.timezone,
      measured.relays ?? [],
      checkedAt,
      days
    );
    const where = { userId_pubkey_startAt_endAt_detailed: key };
    const existing = await tx.analyticsPerformanceWeek.findUnique({ where });
    const saved = parsePerformance(
      existing?.projection,
      account.pubkey,
      window
    );
    if (
      (existing && existing.checkedAt >= checkedAt) ||
      saved?.days.some(
        (day, i) =>
          day.coverage === "covered" && measured.days[i]?.coverage !== "covered"
      )
    )
      return;
    const data = { timezone: window.timezone, checkedAt, projection: measured };
    await tx.analyticsPerformanceWeek.upsert({
      where,
      create: { ...key, ...data },
      update: data,
    });
  });
}

export async function recoverMissingPerformance(
  userId: string,
  pubkey: string,
  windows: ReviewWindow[]
) {
  const account = { pubkey, paid: true };
  const saved = await Promise.all(
    windows.map(async (window) => {
      try {
        const key = scope(userId, account, window);
        const existing = await readPerformance(userId, account, window);
        if (
          existing &&
          (await hasWorkActivityWeek(
            { userId, pubkey },
            key.startAt,
            key.endAt
          ))
        )
          return false;
        await collectWeeklyPerformance(userId, account, window, 3500, true);
        return (
          !existing && Boolean(await readPerformance(userId, account, window))
        );
      } catch (error) {
        logWarning("Paid engagement history recovery failed", {
          userId,
          start: window.start,
          error: error instanceof Error ? error.message : String(error),
        });
        return false;
      }
    })
  );
  return saved.filter(Boolean).length;
}

export async function collectRecentPerformance(
  userId: string,
  account: AccountScope,
  window: ReviewWindow
) {
  await collectWeeklyPerformance(userId, account, window, 5800, account.paid);
  if (!account.paid) return;
  const earlier = weeklyWindow(window.timezone, new Date(window.start * 1000));
  const saved = await readPerformance(userId, account, earlier);
  const key = scope(userId, account, earlier);
  if (
    !saved?.days.every((day) => day.coverage === "covered") ||
    !(await hasWorkActivityWeek(
      { userId, pubkey: account.pubkey },
      key.startAt,
      key.endAt
    ))
  ) {
    await collectWeeklyPerformance(userId, account, earlier, 5800, true);
  }
}

export async function loadWeeklyPerformance(
  userId: string,
  account: AccountScope,
  window: ReviewWindow
) {
  const [current, previous] = await Promise.all([
    readPerformance(userId, account, window),
    account.paid
      ? readPerformance(
          userId,
          account,
          weeklyWindow(window.timezone, new Date(window.start * 1000))
        )
      : null,
  ]);
  if (!current) return null;
  // Only release one explicitly public summary to the basic view.
  const leaders = account.paid
    ? current.leaders
    : current.leaders
        .filter((item) => item.metric === "interactions")
        .slice(0, 1);
  const previews = await readContentPreviews(
    account.pubkey,
    leaders.map((item) => item.id)
  );
  return {
    measuredAt: current.measured_at,
    days: current.days,
    previous:
      previous && comparablePerformance(current, previous)
        ? previous.days
        : null,
    leaders: leaders.flatMap((work) => {
      const preview = previews[work.id];
      return preview ? [{ ...work, preview }] : [];
    }),
  };
}

export function pruneBasicPerformance(floor: Date) {
  return prisma.analyticsPerformanceWeek.deleteMany({
    where: { detailed: false, endAt: { lt: floor } },
  });
}

export type WeeklyPerformanceView = Awaited<
  ReturnType<typeof loadWeeklyPerformance>
>;

export async function loadPerformanceHistory(
  userId: string,
  account: AccountScope,
  windows: ReviewWindow[],
  length: number
) {
  if (!account.paid || !windows[0]) return null;
  const saved = await prisma.analyticsPerformanceWeek.findMany({
    where: {
      userId,
      pubkey: account.pubkey,
      detailed: true,
      startAt: {
        gte: new Date((windows.at(-1)?.start ?? windows[0].start) * 1000),
      },
      endAt: { lte: new Date(windows[0].end * 1000) },
    },
    select: { startAt: true, endAt: true, timezone: true, projection: true },
  });
  if (!saved.length) return null;
  const lookup = new Map(
    saved.map((row) => [`${+row.startAt}/${+row.endAt}`, row])
  );
  const series = windows.map((window) => {
    const record = lookup.get(`${window.start * 1000}/${window.end * 1000}`);
    const observation =
      record?.timezone === window.timezone
        ? parsePerformance(record.projection, account.pubkey, window)
        : null;
    return { label: window.label, start: window.start, observation };
  });
  const comparable = series.every(({ observation }, index) => {
    const next = series[index + 1]?.observation;
    return (
      observation &&
      (index === series.length - 1 ||
        (next && comparablePerformance(observation, next)))
    );
  });
  const metrics = Object.fromEntries(
    performanceMetrics.map((metric) => {
      const data = series.map(({ label, start, observation }) => ({
        label,
        start,
        ...performanceValue(observation?.days ?? [], metric),
      }));
      const current = data.slice(0, length).reverse();
      const previous = data.slice(length);
      const total = (weeks: typeof data) => {
        const collected = weeks.flatMap((week) => week.value ?? []);
        return collected.length
          ? collected.reduce((sum, value) => sum + value, 0)
          : null;
      };
      const currentTotal = total(current);
      const formerTotal = total(previous);
      return [
        metric,
        {
          current,
          currentTotal,
          formerTotal,
          formerMeasured: previous.filter((week) => week.value !== null).length,
          change:
            comparable && currentTotal !== null && formerTotal !== null
              ? currentTotal - formerTotal
              : null,
        },
      ] as const;
    })
  );
  return metrics as Record<PerformanceMetric, (typeof metrics)[string]>;
}

export type PerformanceHistory = Awaited<
  ReturnType<typeof loadPerformanceHistory>
>;
