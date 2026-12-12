import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

import { logWarning } from "~/lib/error-logger.server";

import {
  listSavedDeliveryWeeks,
  savedPublishingDates,
  savePublishingWeek,
} from "./data/publishing-history.server";
import {
  deliveryArchiveDelayMs,
  deliveryOutcomes,
  deliveryTotals,
} from "./publishing-delivery";
import type { ReviewWindow } from "./weekly-review";
import {
  earlierWeeklyWindows,
  weeklyDates,
  weeklyWindow,
} from "./weekly-window.server";

const weekCounts = z.enum(["13", "26", "52"]);
const snapshot = z.object({
  version: z.literal(1),
  graceMinutes: z.int().positive(),
  capturedAt: z.iso.datetime(),
  groups: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      counts: z.partialRecord(z.enum(deliveryOutcomes), z.int().nonnegative()),
    })
  ),
});

function historyEnd(current: ReviewWindow, value: string | null) {
  if (!value || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return current;
  try {
    const date = Temporal.PlainDate.from(value);
    if (date.toString() > weeklyDates(current).to) return current;
    const followingMonday = date.add({ days: 8 - date.dayOfWeek });
    const end = followingMonday.toZonedDateTime(current.timezone);
    return weeklyWindow(current.timezone, new Date(end.epochMilliseconds));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return current;
  }
}

export async function loadPublishingHistory(
  userId: string,
  account: { pubkey: string; timezone: string | null },
  params: URLSearchParams,
  now: Date
) {
  const weeks = weekCounts.safeParse(params.get("deliveryWeeks")).data ?? "13";
  const current = weeklyWindow(account.timezone, now);
  const latest = historyEnd(current, params.get("deliveryThrough"));
  const windows = [latest, ...earlierWeeklyWindows(latest, Number(weeks) - 1)];
  const earliest = windows.at(-1) ?? latest;
  const read = () =>
    listSavedDeliveryWeeks({
      userId,
      pubkey: account.pubkey,
      earliest: earliest.start,
      latest: latest.start,
    });

  let saved = await read();
  const { from: currentFrom } = weeklyDates(current);
  if (
    latest.start === current.start &&
    +now >= current.end * 1000 + deliveryArchiveDelayMs &&
    !saved.some((row) => savedPublishingDates(row).from === currentFrom)
  ) {
    // Let the first paid visit capture the most recent completed week without
    // waiting for an hourly refresh. Older gaps stay unavailable.
    const captured = await savePublishingWeek(
      userId,
      account.pubkey,
      current,
      now
    )
      .then(() => true)
      .catch(() => {
        logWarning("Publishing history capture failed", { userId });
        return false;
      });
    if (captured) saved = await read();
  }

  const entries = saved.flatMap((row) => {
    const parsed = snapshot.safeParse(row.queueDelivery).data;
    if (!parsed) return [];
    const period = {
      start: +row.startAt / 1000,
      end: +row.endAt / 1000,
      timezone: row.timezone,
    } satisfies Pick<ReviewWindow, "start" | "end" | "timezone">;
    return [
      {
        ...parsed,
        ...period,
        ...savedPublishingDates(row),
        totals: deliveryTotals(parsed.groups),
      },
    ];
  });
  entries.sort(
    (a, b) =>
      Date.parse(b.capturedAt) - Date.parse(a.capturedAt) || b.start - a.start
  );
  const timeline = windows.map((window) => {
    const { from, to } = weeklyDates(window);
    return {
      from,
      to,
      label: window.label,
      snapshots: entries.filter((entry) => entry.from === from),
    };
  });
  const requested = params.get("deliveryWeek") ?? params.get("period");
  const selected =
    timeline.find((row) => row.from === requested) ??
    timeline.find((row) => row.snapshots.length > 0) ??
    timeline[0];
  return {
    weeks,
    timezone: current.timezone,
    through: weeklyDates(latest).from,
    latestDay: weeklyDates(current).to,
    timeline: timeline.map(({ snapshots, ...week }) => ({
      ...week,
      totals: snapshots[0]?.totals ?? null,
    })),
    selected,
  };
}

export type PublishingHistoryView = Awaited<
  ReturnType<typeof loadPublishingHistory>
>;
