import { Temporal } from "@js-temporal/polyfill";

import type { ReviewWindow } from "./weekly-review";

export function weeklyWindow(timezone: string | null, now: Date): ReviewWindow {
  let local = Temporal.Instant.fromEpochMilliseconds(
    now.getTime()
  ).toZonedDateTimeISO("UTC");
  try {
    local = local.withTimeZone(timezone ?? "UTC");
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  const end = local.subtract({ days: local.dayOfWeek - 1 }).startOfDay();
  const start = end.subtract({ days: 7 }).startOfDay();
  const timeZone = start.timeZoneId;
  const seconds = (value: Temporal.ZonedDateTime) =>
    value.epochMilliseconds / 1000;
  const weekday = new Intl.DateTimeFormat("en", { weekday: "short", timeZone });
  const date = new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone,
  });
  return {
    timezone: timeZone,
    start: seconds(start),
    end: seconds(end),
    label: date.formatRange(
      start.epochMilliseconds,
      end.subtract({ days: 1 }).epochMilliseconds
    ),
    days: Array.from({ length: 7 }, (_, index) => {
      const day = start.add({ days: index }).startOfDay();
      return {
        startsAt: seconds(day),
        label: weekday.format(day.epochMilliseconds),
      };
    }),
  };
}

export function earlierWeeklyWindows(current: ReviewWindow, count: number) {
  const windows: ReviewWindow[] = [];
  let window = current;
  for (let index = 0; index < count; index++) {
    window = weeklyWindow(current.timezone, new Date(window.start * 1000));
    windows.push(window);
  }
  return windows;
}

export function weeklyDates(
  window: Pick<ReviewWindow, "start" | "end" | "timezone">
) {
  const date = (seconds: number) =>
    Temporal.Instant.fromEpochMilliseconds(seconds * 1000)
      .toZonedDateTimeISO(window.timezone)
      .toPlainDate()
      .toString();
  return { from: date(window.start), to: date(window.end - 1) };
}

export function analyticsWeeks(timezone: string | null, now: Date) {
  const current = weeklyWindow(timezone, now);
  return [current, ...earlierWeeklyWindows(current, 11)].map((window) => ({
    window,
    ...weeklyDates(window),
  }));
}

export function nextWeeklyReviewBoundary(
  window: Pick<ReviewWindow, "end" | "timezone">
) {
  return Temporal.Instant.fromEpochMilliseconds(window.end * 1000)
    .toZonedDateTimeISO(window.timezone)
    .add({ days: 7 })
    .startOfDay()
    .toInstant()
    .toString();
}

export function selectedAnalyticsWeek(
  timezone: string | null,
  period: string | null,
  now: Date
) {
  if (!period || !/^\d{4}-\d{2}-\d{2}$/.test(period)) return;
  return analyticsWeeks(timezone, now).find((week) => week.from === period);
}

export function recentAnalyticsInterest(now: Date) {
  return new Date(now.getTime() - 30 * 86_400_000);
}
