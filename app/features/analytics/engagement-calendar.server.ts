import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { logWarning } from "~/lib/error-logger.server";

import { analyticsRange } from "./analytics-range.server";
import {
  claimEngagementHistory,
  finishEngagementHistory,
  readEngagementDays,
  saveEngagementDays,
} from "./data/engagement-history.server";
import { milestoneMetrics, type MilestoneMetric } from "./milestones";

const hour = 3600_000;
const retentionDays = 30;
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const seconds = z.int().positive();
const metricSchema = z.enum(milestoneMetrics);
const calendarResponse = z.object({
  pubkey: hex,
  selected: seconds,
  metric: metricSchema,
  captured_at: z.iso.datetime({ offset: true }),
  days: z
    .array(
      z.object({
        start: seconds,
        end: seconds,
        status: z.enum(["covered", "observed", "pending", "unavailable"]),
        count: z.int().nonnegative().nullable(),
        targets: z.int().nonnegative().max(2_147_483_647),
      })
    )
    .max(retentionDays),
  works: z
    .array(
      z.object({
        id: hex,
        kind: z.union([z.literal(1), z.literal(30023)]),
        at: seconds,
        excerpt: z.string().max(440),
        count: z.int().positive(),
      })
    )
    .max(8),
});

export function engagementCalendarRequest(
  timezone: string | null,
  params: URLSearchParams,
  now = new Date()
) {
  const metric = metricSchema.safeParse(params.get("metric")).data ?? "replies";
  let range = analyticsRange(timezone, params, now);
  const latestDate = Temporal.Instant.fromEpochMilliseconds(+now)
    .toZonedDateTimeISO(range.timezone)
    .toPlainDate()
    .subtract({ days: 1 });
  const latest = latestDate.toString();
  const sourceFrom = latestDate
    .subtract({ days: retentionDays - 1 })
    .toString();
  if (
    range.error ||
    range.to > latest ||
    Temporal.PlainDate.from(range.from).until(range.to).days >= retentionDays
  ) {
    range = {
      ...analyticsRange(timezone, new URLSearchParams(), now),
      error: "Choose up to 30 completed days.",
    };
  }
  const first = Temporal.PlainDate.from(range.from);
  const end = Temporal.PlainDate.from(range.to);
  const days = [];
  for (
    let day = Temporal.PlainDate.from(range.from);
    Temporal.PlainDate.compare(day, end) <= 0;
    day = day.add({ days: 1 })
  ) {
    days.push({
      date: day.toString(),
      start: day.toZonedDateTime(range.timezone).epochMilliseconds / 1000,
      end:
        day.add({ days: 1 }).toZonedDateTime(range.timezone).epochMilliseconds /
        1000,
    });
  }
  const selected =
    days.find((day) => day.date === params.get("day")) ?? days.at(-1)!;
  const bounds = [...days.map((day) => day.start), range.end.getTime() / 1000];
  return {
    range,
    latest,
    sourceFrom,
    metric,
    days,
    selected,
    bounds,
    previous: {
      from: first.subtract({ days: days.length }).toString(),
      to: first.subtract({ days: 1 }).toString(),
    },
    next:
      range.to < latest
        ? {
            from: end.add({ days: 1 }).toString(),
            to:
              range.to < latestDate.subtract({ days: days.length }).toString()
                ? end.add({ days: days.length }).toString()
                : latest,
          }
        : null,
  };
}

async function readCalendar(
  pubkey: string,
  metric: MilestoneMetric,
  bounds: number[],
  selected: number
) {
  const query = new URLSearchParams({ metric, day: String(selected) });
  for (const bound of bounds) query.append("boundary", String(bound));
  const response = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/engagement-calendar?${query}`,
    { timeoutMs: 2000 }
  );
  const result = calendarResponse.safeParse(
    response?.status === 200 ? response.body : null
  ).data;
  if (
    result?.pubkey !== pubkey ||
    result.metric !== metric ||
    result.selected !== selected ||
    Date.parse(result.captured_at) < (bounds.at(-1) ?? 0) * 1000 ||
    result.days.length !== bounds.length - 1 ||
    result.days.some((day, i) => {
      const available = day.status === "covered" || day.status === "observed";
      return (
        day.start !== bounds[i] ||
        day.end !== bounds[i + 1] ||
        available !== (day.count !== null) ||
        (day.status === "observed" && day.count === 0) ||
        (day.count === null ? day.targets !== 0 : day.targets > day.count)
      );
    })
  ) {
    return null;
  }
  const selectedDay = result.days.find((day) => day.start === selected);
  if (
    !selectedDay ||
    result.works.length !== Math.min(selectedDay.targets, 8) ||
    new Set(result.works.map((work) => work.id)).size !== result.works.length ||
    result.works.reduce((sum, work) => sum + work.count, 0) >
      (selectedDay.count ?? 0)
  ) {
    return null;
  }
  return { ...result, captured_at: new Date(result.captured_at).toISOString() };
}

export async function loadEngagementCalendar(
  userId: string,
  pubkey: string,
  timezone: string | null,
  params: URLSearchParams,
  now = new Date()
) {
  const calendar = engagementCalendarRequest(timezone, params, now);
  const {
    range,
    latest,
    sourceFrom,
    metric,
    days,
    selected,
    bounds,
    previous,
    next,
  } = calendar;
  const firstLive = days.findIndex((day) => day.date >= sourceFrom);
  const liveSelection =
    selected.date >= sourceFrom ? selected.start : days.at(-1)?.start;
  const [saved, live] = await Promise.all([
    readEngagementDays(userId, pubkey, metric, range.start, range.end),
    firstLive >= 0 && liveSelection !== undefined
      ? readCalendar(pubkey, metric, bounds.slice(firstLive), liveSelection)
      : null,
  ]);
  if (live) {
    await saveEngagementDays(
      userId,
      pubkey,
      metric,
      range.timezone,
      live
    ).catch((error) =>
      logWarning("Failed to save daily engagement totals", {
        userId,
        error: String(error),
      })
    );
  }
  const byBounds = new Map(
    saved.map((row) => [`${+row.startAt / 1000}/${+row.endAt / 1000}`, row])
  );
  const liveTime = live ? Date.parse(live.captured_at) : 0;
  const measurements = days.map(({ date, start, end }, index) => {
    const archive = byBounds.get(`${start}/${end}`);
    const current = live?.days[index - firstLive];
    const changed =
      archive != null &&
      current?.count != null &&
      (Number(archive.count) !== current.count ||
        archive.targets !== current.targets);
    if (
      archive &&
      (!live ||
        current?.count == null ||
        (archive.covered && current.status !== "covered") ||
        +archive.capturedAt > liveTime ||
        (+archive.capturedAt === liveTime && changed))
    ) {
      return {
        date,
        count: Number(archive.count),
        status: archive.covered ? ("covered" as const) : ("observed" as const),
        targets: archive.targets,
        source: "archive" as const,
        capturedAt: archive.capturedAt.toISOString(),
        correctedAt: archive.correctedAt?.toISOString() ?? null,
      };
    }
    const correctedAt = changed
      ? live?.captured_at
      : archive?.correctedAt?.toISOString();
    return {
      date,
      count: current?.count ?? null,
      status:
        current?.status ??
        (date < sourceFrom ? ("unavailable" as const) : ("pending" as const)),
      targets: current?.targets ?? 0,
      source: current?.count != null ? ("live" as const) : null,
      capturedAt: current?.count != null ? (live?.captured_at ?? null) : null,
      correctedAt: correctedAt ?? null,
    };
  });
  const selectedDay = measurements.find((day) => day.date === selected.date);
  const works =
    live?.selected === selected.start && selectedDay?.source === "live"
      ? live.works
      : null;
  return {
    range,
    latest,
    metric,
    previous,
    next,
    selected: selected.date,
    days: measurements,
    works,
  };
}

export async function captureEngagementHistory(
  userId: string,
  pubkey: string,
  timezone: string,
  now: Date
) {
  const lease = new Date(+now + hour / 2);
  if (!(await claimEngagementHistory(userId, now, lease))) return;

  const latest = Temporal.Instant.fromEpochMilliseconds(+now)
    .toZonedDateTimeISO(timezone)
    .toPlainDate()
    .subtract({ days: 1 });
  const params = new URLSearchParams({
    from: latest.subtract({ days: retentionDays - 1 }).toString(),
    to: latest.toString(),
  });
  const { bounds, selected } = engagementCalendarRequest(timezone, params, now);
  let complete = true;
  for (const metric of milestoneMetrics) {
    try {
      const capture = await readCalendar(
        pubkey,
        metric,
        bounds,
        selected.start
      );
      if (capture)
        await saveEngagementDays(userId, pubkey, metric, timezone, capture);
      else complete = false;
    } catch (error) {
      complete = false;
      logWarning("Daily engagement archive check failed", {
        userId,
        metric,
        error: String(error),
      });
    }
  }
  await finishEngagementHistory(
    userId,
    lease,
    new Date(+now + (complete ? 24 : 2) * hour)
  );
}

export type EngagementCalendarView = Awaited<
  ReturnType<typeof loadEngagementCalendar>
>;
