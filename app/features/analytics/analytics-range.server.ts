import { Temporal } from "@js-temporal/polyfill";

import {
  selectedAnalyticsWeek,
  weeklyDates,
  weeklyWindow,
} from "./weekly-window.server";

export function withAnalyticsPeriod(
  timezone: string | null,
  params: URLSearchParams,
  now = new Date()
) {
  if (params.has("from") || params.has("to")) return params;
  const week = selectedAnalyticsWeek(timezone, params.get("period"), now);
  if (!week) return params;
  const scoped = new URLSearchParams(params);
  scoped.set("from", week.from);
  scoped.set("to", week.to);
  return scoped;
}

export function analyticsRange(
  timezone: string | null,
  params: URLSearchParams,
  now = new Date()
) {
  const week = weeklyWindow(timezone, now);
  const fallback = {
    ...weeklyDates(week),
    start: new Date(week.start * 1000),
    end: new Date(week.end * 1000),
    timezone: week.timezone,
    error: null as string | null,
  };
  const scoped = withAnalyticsPeriod(timezone, params, now);
  const inputFrom = scoped.get("from"),
    inputTo = scoped.get("to");
  if (!inputFrom && !inputTo) return fallback;
  const isDate = (value: string | null): value is string =>
    value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value);
  try {
    if (!isDate(inputFrom) || !isDate(inputTo)) throw new RangeError();
    const from = Temporal.PlainDate.from(inputFrom);
    const to = Temporal.PlainDate.from(inputTo);
    const start = from.toZonedDateTime(week.timezone).epochMilliseconds;
    const end = to
      .add({ days: 1 })
      .toZonedDateTime(week.timezone).epochMilliseconds;
    if (
      Temporal.PlainDate.compare(from, to) > 0 ||
      from.until(to).days > 89 ||
      start > now.getTime()
    )
      throw new RangeError();
    return {
      from: inputFrom,
      to: inputTo,
      start: new Date(start),
      end: new Date(end),
      timezone: week.timezone,
      error: null,
    };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return {
      ...fallback,
      error: "Choose a start and end date within a 90-day range.",
    };
  }
}

export function contentDateRange(
  timezone: string | null,
  filters: { from: string; to: string }
) {
  if (!filters.from && !filters.to) return null;
  return analyticsRange(timezone, new URLSearchParams(filters));
}

export function retainedAnalyticsRange(
  timezone: string | null,
  params: URLSearchParams,
  now = new Date()
) {
  let range = analyticsRange(timezone, params, now);
  const today = Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(range.timezone)
    .toPlainDate();
  const oldest = today.subtract({ days: 30 }).toString();
  const latest = today.subtract({ days: 1 }).toString();
  if (range.error || range.from < oldest || range.to > latest) {
    const week = selectedAnalyticsWeek(timezone, params.get("period"), now);
    if (!range.error && week?.from === range.from && week.to === range.to) {
      return {
        range: {
          ...range,
          error: "This week is outside the retained history for this view.",
        },
        oldest,
        latest,
        outsideRetention: true,
      };
    }
    range = {
      ...analyticsRange(timezone, new URLSearchParams(), now),
      error: "Choose dates from the last 30 completed days.",
    };
  }
  return { range, oldest, latest, outsideRetention: false };
}
