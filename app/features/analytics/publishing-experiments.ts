import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

import { quantile } from "./milestones";

export const experimentMinimum = 10;
export const experimentCoverage = 0.8;
export const experimentFormats = ["text", "image", "video", "link"] as const;
export const experimentMetrics = [
  "interactions",
  "replies",
  "reposts",
  "sats",
] as const;
export const experimentHours = [0, 6, 12, 18] as const;

const slot = z.enum(["0", "6", "12", "18"]).transform(Number);
export const experimentInput = z
  .discriminatedUnion("mode", [
    z.object({ mode: z.literal("timing"), target: slot }),
    z.object({
      mode: z.literal("frequency"),
      target: z
        .string()
        .regex(/^[1-9]\d?$/)
        .transform(Number),
    }),
  ])
  .and(
    z.object({
      queue: z.string().min(1).max(64),
      format: z.enum(experimentFormats),
      metric: z.enum(experimentMetrics),
      slot,
    })
  )
  .refine((value) => value.mode !== "timing" || value.slot !== value.target, {
    message: "Choose different timing windows.",
  });

export type ExperimentInput = z.output<typeof experimentInput>;

export interface ExperimentPost {
  time: Date;
  format: string | null;
  value: number | null;
}

export function experimentDates(now: Date, timezone: string) {
  const today = Temporal.Instant.fromEpochMilliseconds(+now)
    .toZonedDateTimeISO(timezone)
    .toPlainDate();
  const day = (offset: number) =>
    new Date(
      today.add({ days: offset }).toZonedDateTime(timezone).epochMilliseconds
    );
  return {
    baselineStart: day(-15),
    baselineEnd: day(-1),
    startsAt: day(1),
    endsAt: day(15),
    reviewAt: day(17),
  };
}

export function experimentStatistics(
  posts: ExperimentPost[],
  format: ExperimentInput["format"],
  hour: number,
  start: Date,
  timezone: string
) {
  const date = (time: Date) =>
    Temporal.Instant.fromEpochMilliseconds(+time).toZonedDateTimeISO(timezone);
  const secondWeek = date(start).add({ days: 7 }).epochMilliseconds;
  const cadence: [number, number] = [0, 0];
  const inWindow: [number, number] = [0, 0];
  const values: number[] = [];
  let eligible = 0;
  for (const post of posts) {
    const week = +post.time < secondWeek ? 0 : 1;
    cadence[week]++;
    const localHour = date(post.time).hour;
    if (localHour < hour || localHour >= hour + 6) continue;
    inWindow[week]++;
    // Unknown formats remain in the denominator so missing checkpoints cannot
    // make an experiment appear to have higher coverage than it does.
    if (post.format !== format && post.format !== null) continue;
    eligible++;
    if (post.value !== null) values.push(post.value);
  }
  values.sort((a, b) => a - b);
  const measured = values.length;
  const enough =
    measured >= experimentMinimum && measured >= eligible * experimentCoverage;
  return {
    cadence,
    inWindow,
    eligible,
    measured,
    median: enough ? quantile(values, 0.5) : null,
    lower: enough ? quantile(values, 0.25) : null,
    upper: enough ? quantile(values, 0.75) : null,
    withoutLargest: enough ? quantile(values.slice(0, -1), 0.5) : null,
  };
}

const counts = z.tuple([z.int().nonnegative(), z.int().nonnegative()]);
export const experimentStatsSchema = z.object({
  cadence: counts,
  inWindow: counts,
  eligible: z.int().nonnegative(),
  measured: z.int().nonnegative(),
  median: z.number().nullable(),
  lower: z.number().nullable(),
  upper: z.number().nullable(),
  withoutLargest: z.number().nullable(),
});

export type ExperimentStatistics = z.infer<typeof experimentStatsSchema>;

const weeks = [0, 1] as const;

export function baselineIssue(
  input: ExperimentInput,
  baseline: ExperimentStatistics
) {
  if (baseline.median === null)
    return "The baseline needs at least 10 covered posts and 80% coverage in this format and time window.";
  if (baseline.cadence.includes(0))
    return "Both baseline weeks need recorded original notes from this queue.";
  if (
    weeks.some(
      (week) =>
        baseline.inWindow[week] < baseline.cadence[week] * experimentCoverage
    )
  ) {
    return "Choose a baseline window that contains at least 80% of this queue’s original notes in each week.";
  }
  if (
    input.mode === "frequency" &&
    baseline.cadence[0] !== baseline.cadence[1]
  ) {
    return "A frequency test needs a stable starting cadence. The two baseline weeks had different counts.";
  }
  if (input.mode === "frequency" && baseline.cadence[0] === input.target) {
    return "Choose a different number of notes per week from the baseline.";
  }
  return null;
}

export function experimentOutcomeIssue(
  input: ExperimentInput,
  baseline: ExperimentStatistics,
  outcome: ExperimentStatistics
) {
  if (outcome.median === null)
    return "The test has too few covered first-day results for a comparison.";
  if (
    weeks.some(
      (week) =>
        outcome.inWindow[week] < outcome.cadence[week] * experimentCoverage
    )
  ) {
    return "Fewer than 80% of original notes stayed within the planned time window in at least one test week.";
  }
  const cadenceMatched = weeks.every((week) => {
    const actual = outcome.cadence[week];
    if (input.mode === "frequency") return actual === input.target;
    return (
      Math.abs(actual - baseline.cadence[week]) <= baseline.cadence[week] / 4
    );
  });
  return cadenceMatched
    ? null
    : "The actual publishing frequency differed from the planned test.";
}
