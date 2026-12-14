import { z } from "zod";

import type { PerformanceDay } from "./weekly-performance";

const count = z.int().nonnegative();
const work = z.object({
  id: z.string().regex(/^[0-9a-f]{64}$/),
  kind: z.union([z.literal(1), z.literal(30023)]),
  published_at: count.max(253402300799),
  replies: count,
  reactions: count,
  reposts: count,
});

const workDay = z.object({
  start: count,
  end: count,
  coverage: z.enum(["covered", "unconfirmed", "limited", "unavailable"]),
  targets: count.nullable(),
  works: z.array(work).max(256).nullable(),
});

const workDays = z.object({ work_days: z.array(workDay).length(7) });
export type WorkActivityDay = z.infer<typeof workDay>;

export function readWorkActivityDays(
  input: unknown,
  summaries: PerformanceDay[]
) {
  const parsed = workDays.safeParse(input).data;
  if (!parsed) return [];
  return parsed.work_days.filter((day, index) => {
    const summary = summaries[index];
    if (
      summary?.start !== day.start ||
      summary.end !== day.end ||
      summary.coverage === "unavailable"
    )
      return false;
    if (day.coverage === "limited")
      return day.works === null && day.targets !== null && day.targets > 256;
    if (!day.works) return false;
    if (day.coverage !== summary.coverage || day.targets !== day.works.length)
      return false;
    const ids = new Set<string>();
    const total = { replies: 0, reactions: 0, reposts: 0 };
    for (const work of day.works) {
      if (
        ids.has(work.id) ||
        work.replies + work.reactions + work.reposts === 0
      )
        return false;
      ids.add(work.id);
      total.replies += work.replies;
      total.reactions += work.reactions;
      total.reposts += work.reposts;
    }
    return (
      total.replies === (summary.replies ?? 0) &&
      total.reactions === (summary.reactions ?? 0) &&
      total.reposts === (summary.reposts ?? 0)
    );
  });
}
