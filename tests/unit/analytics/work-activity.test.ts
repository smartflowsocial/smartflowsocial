import { describe, expect, it } from "vitest";

import type { PerformanceDay } from "~/features/analytics/weekly-performance";
import { readWorkActivityDays } from "~/features/analytics/work-activity";

const id = "a".repeat(64);
const work = {
  id,
  kind: 1,
  published_at: 300,
  replies: 1,
  reactions: 2,
  reposts: 0,
};
const summaries: PerformanceDay[] = Array.from({ length: 7 }, (_, index) => ({
  start: 1000 + index * 86400,
  end: 1000 + (index + 1) * 86400,
  coverage: "covered",
  posts: 0,
  replies: index ? 0 : 1,
  reactions: index ? 0 : 2,
  reposts: 0,
  interactions: index ? 0 : 3,
}));

function archive() {
  return {
    work_days: summaries.map((day, index) => ({
      ...day,
      targets: index ? 0 : 1,
      works: index ? [] : [work],
    })),
  };
}

describe("work activity archive contract", () => {
  it("keeps exact per-work contributions and explicitly covered zero days", () => {
    expect(readWorkActivityDays(archive(), summaries)).toMatchObject([
      { works: [work] },
      ...Array.from({ length: 6 }, () => ({ coverage: "covered", works: [] })),
    ]);
    expect(readWorkActivityDays({ days: summaries }, summaries)).toEqual([]);
  });

  it("isolates duplicate, mismatched and partial days instead of inventing archived zeros", () => {
    const data = archive();
    const first = data.work_days[0]!;
    first.targets = 2;
    first.works = [work, work];
    data.work_days[1]!.start += 60;
    const third = data.work_days[2]!;
    third.targets = 1;
    third.works = [work];
    expect(
      readWorkActivityDays(data, summaries).map(({ start }) => start)
    ).toEqual(summaries.slice(3).map(({ start }) => start));
  });

  it("keeps limit metadata without treating the work list as complete", () => {
    const [day, ...rest] = archive().work_days;
    const data = {
      work_days: [
        { ...day, coverage: "limited", targets: 257, works: null },
        ...rest,
      ],
    };
    expect(readWorkActivityDays(data, summaries)[0]).toMatchObject({
      coverage: "limited",
      works: null,
      targets: 257,
    });
    data.work_days[0]!.coverage = "unavailable";
    expect(readWorkActivityDays(data, summaries)).toHaveLength(6);
  });
});
