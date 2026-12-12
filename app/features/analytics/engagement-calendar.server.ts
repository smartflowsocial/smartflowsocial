import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import { retainedAnalyticsRange } from "./analytics-range.server";
import { milestoneMetrics } from "./milestones";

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
        targets: z.int().nonnegative(),
      })
    )
    .max(30),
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
  const { range, oldest, latest, outsideRetention } = retainedAnalyticsRange(
    timezone,
    params,
    now
  );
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
    });
  }
  const selected =
    days.find((day) => day.date === params.get("day")) ?? days.at(-1)!;
  const bounds = [...days.map((day) => day.start), range.end.getTime() / 1000];
  return {
    range,
    oldest,
    latest,
    metric,
    days,
    selected,
    bounds,
    outsideRetention,
  };
}

export async function loadEngagementCalendar(
  pubkey: string,
  timezone: string | null,
  params: URLSearchParams
) {
  const {
    range,
    oldest,
    latest,
    metric,
    days,
    selected,
    bounds,
    outsideRetention,
  } = engagementCalendarRequest(timezone, params);
  const view = { range, oldest, latest, metric, days, selected: selected.date };
  if (outsideRetention) return { ...view, measurements: null };
  const query = new URLSearchParams({ metric, day: String(selected.start) });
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
    result.selected !== selected.start ||
    result.days.length !== days.length ||
    result.days.some((day, i) => {
      const available = day.status === "covered" || day.status === "observed";
      return (
        day.start !== bounds[i] ||
        day.end !== bounds[i + 1] ||
        available !== (day.count !== null) ||
        (day.status === "observed" && day.count === 0)
      );
    })
  ) {
    return { ...view, measurements: null };
  }
  const selectedDay = result.days.find((day) => day.start === selected.start)!;
  if (
    result.works.length !== Math.min(selectedDay.targets, 8) ||
    new Set(result.works.map((work) => work.id)).size !== result.works.length ||
    result.works.reduce((sum, work) => sum + work.count, 0) >
      (selectedDay.count ?? 0)
  ) {
    return { ...view, measurements: null };
  }
  return {
    ...view,
    measurements: {
      capturedAt: result.captured_at,
      days: days.map((day, i) => ({ ...result.days[i]!, date: day.date })),
      works: result.works,
    },
  };
}

export type EngagementCalendarView = Awaited<
  ReturnType<typeof loadEngagementCalendar>
>;
