import { Temporal } from "@js-temporal/polyfill";

import { env } from "~/lib/env.server";

import { readAudienceMetric } from "./audience-observation";
import {
  readAudienceObservations,
  readFollowerObservations,
} from "./data/follower-history.server";
import { followerComparisonHeld } from "./follower-comparison.server";
import { followerTrendLengths } from "./follower-trends";
import { readLocalAudience } from "./local-audience.server";
import { selectedAnalyticsWeek, weeklyWindow } from "./weekly-window.server";

function readDate(input: string | null) {
  if (!input || !/^\d{4}-\d{2}-\d{2}$/.test(input)) return null;
  try {
    return Temporal.PlainDate.from(input);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return null;
  }
}

function latestByLocalDay<T extends { checkedAt: Date }>(
  rows: T[],
  from: Temporal.PlainDate,
  zone: string
) {
  const daily = new Map<number, T>();
  for (const row of rows) {
    const localDate = Temporal.Instant.fromEpochMilliseconds(+row.checkedAt)
      .toZonedDateTimeISO(zone)
      .toPlainDate();
    const index = from.until(localDate).days;
    const previous = daily.get(index);
    if (!previous || row.checkedAt > previous.checkedAt) daily.set(index, row);
  }
  return [...daily].sort(([earlier], [later]) => earlier - later);
}

export async function loadFollowerTrends(
  userId: string,
  timezone: string | null,
  params: URLSearchParams,
  now: Date,
  pubkey?: string
) {
  const currentWeek = weeklyWindow(timezone, now);
  const zone = currentWeek.timezone;
  const today = Temporal.Instant.fromEpochMilliseconds(+now)
    .toZonedDateTimeISO(zone)
    .toPlainDate();
  const scopedWeek = selectedAnalyticsWeek(zone, params.get("period"), now);
  const earlierWeekEnd =
    scopedWeek && scopedWeek.window.start < currentWeek.start
      ? Temporal.PlainDate.from(scopedWeek.to)
      : null;
  const input = params.get("through");
  const chosen = readDate(input);
  const invalidDate =
    input != null && (!chosen || Temporal.PlainDate.compare(chosen, today) > 0);
  const through = (invalidDate ? null : chosen) ?? earlierWeekEnd ?? today;
  const length =
    followerTrendLengths.find((item) => String(item) === params.get("days")) ??
    30;
  const from = through.subtract({ days: length - 1 });
  const start = from.toZonedDateTime(zone).epochMilliseconds;
  const nextDay = through.add({ days: 1 }).toZonedDateTime(zone);
  const end = Math.min(nextDay.epochMilliseconds, +now + 1);
  const bounds = [new Date(start), new Date(end)] as const;
  const [rows, current, audience] = await Promise.all([
    readFollowerObservations(userId, ...bounds),
    pubkey && through.equals(today) ? readLocalAudience(pubkey) : null,
    env.ANALYTICS_VERSIONED_AUDIENCE_ENABLED === "true"
      ? readAudienceObservations(userId, ...bounds)
      : null,
  ]);
  const dayFormat = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: zone,
  });
  const checkedFormat = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: zone,
  });
  const points = latestByLocalDay(rows, from, zone).map(([index, row]) => ({
    index,
    date: dayFormat.format(row.checkedAt),
    count: row.count,
    checkedAt: row.checkedAt.toISOString(),
    checkLabel: checkedFormat.format(row.checkedAt),
  }));
  const audiencePoints = audience
    ? latestByLocalDay(audience, from, zone).map(([, row]) => ({
        checkedAt: row.checkedAt.toISOString(),
        checkLabel: checkedFormat.format(row.checkedAt),
        observed: readAudienceMetric(row.observed),
        qualified: readAudienceMetric(row.qualified),
      }))
    : null;
  const comparisonHeld = followerComparisonHeld(rows);
  const first = points[0] ?? null;
  const latest = points.at(-1) ?? null;
  const next = through.add({ days: length });
  return {
    timezone: zone,
    through: through.toString(),
    today: today.toString(),
    length,
    invalidDate,
    label: dayFormat.formatRange(start, nextDay.epochMilliseconds - 1),
    fromLabel: dayFormat.format(start),
    throughLabel: dayFormat.format(nextDay.epochMilliseconds - 1),
    previous: through.subtract({ days: length }).toString(),
    next: through.equals(today)
      ? null
      : (Temporal.PlainDate.compare(next, today) < 0 ? next : today).toString(),
    first,
    latest,
    current,
    comparisonHeld,
    change:
      !comparisonHeld && first && latest && points.length > 1
        ? latest.count - first.count
        : null,
    points,
    audiencePoints,
  };
}

export type FollowerTrends = Awaited<ReturnType<typeof loadFollowerTrends>>;
