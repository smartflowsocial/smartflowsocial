import { z } from "zod";

export const rankingMetrics = [
  "interactions",
  "reactions",
  "replies",
  "reposts",
] as const;
export const performanceMetrics = ["posts", ...rankingMetrics] as const;
export type RankingMetric = (typeof rankingMetrics)[number];
export type PerformanceMetric = (typeof performanceMetrics)[number];

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.int().nonnegative();
const metrics = z.object({
  interactions: count,
  reactions: count,
  replies: count,
  reposts: count,
});
const day = metrics.partial().extend({
  interactions: count.nullable(),
  reactions: count.nullable(),
  replies: count.nullable(),
  reposts: count.nullable(),
  posts: count.nullable(),
  start: count,
  end: count,
  coverage: z.enum(["covered", "unconfirmed", "unavailable"]),
});
const leader = metrics.extend({
  id: hex,
  kind: z.union([z.literal(1), z.literal(30023)]),
  published_at: count.max(253402300799),
  metric: z.enum(rankingMetrics),
  value: count.positive(),
  rank: count.positive(),
});
export const performanceSchema = z.object({
  pubkey: hex,
  definition: z.literal("creator-performance-v1"),
  measured_at: z.iso.datetime({ offset: true }),
  retained_from: count,
  relays: z.array(z.string().max(512)).max(100).nullable(),
  days: z.array(day).length(7),
  leaders: z.array(leader).max(80),
});

export type PerformanceWeek = z.infer<typeof performanceSchema>;
export type PerformanceDay = z.infer<typeof day>;

export function performanceValue(
  days: PerformanceDay[],
  metric: PerformanceMetric
) {
  const measured = days.flatMap((item) => item[metric] ?? []);
  const sum = measured.reduce((total, value) => total + value, 0);
  return {
    value: measured.length ? sum : null,
    covered:
      days.length === 7 &&
      measured.length === days.length &&
      days.every((item) => item.coverage === "covered"),
  };
}

export function comparablePerformance(
  first: PerformanceWeek,
  second: PerformanceWeek
) {
  return Boolean(
    first.definition === second.definition &&
    first.days[0]?.start === second.days.at(-1)?.end &&
    first.relays?.length &&
    second.relays?.length === first.relays.length &&
    first.relays.every((relay) => second.relays?.includes(relay)) &&
    first.days.every((day) => day.coverage === "covered") &&
    second.days.every((day) => day.coverage === "covered")
  );
}
