import { describe, expect, it } from "vitest";

import { selectOverviewFinding } from "~/features/analytics/overview-finding";
import type { PerformanceDay } from "~/features/analytics/weekly-performance";
import { weeklyWindow } from "~/features/analytics/weekly-window.server";

const window = weeklyWindow("Europe/Riga", new Date("2026-12-13T17:00:00Z"));
const defaults = {
  window,
  goal: "highlights",
  paid: true,
  replies: { covered: false },
  support: { covered: false },
} as const;

function days(
  reposts: number,
  coverage: PerformanceDay["coverage"] = "covered"
) {
  return window.days.map((day, index): PerformanceDay => ({
    start: day.startsAt,
    end: window.days[index + 1]?.startsAt ?? window.end,
    coverage,
    posts: 1,
    interactions: 20 + reposts,
    reactions: 18,
    replies: 2,
    reposts,
  }));
}

describe("weekly Analytics lead", () => {
  it("uses a material change in the creator's distribution goal", () => {
    const finding = selectOverviewFinding({
      ...defaults,
      goal: "distribution",
      data: {
        days: days(2),
        previous: days(1),
        measuredAt: "2026-12-13T17:00:00Z",
        leaders: [],
      },
    });
    expect(finding?.metric).toBe("reposts");
    expect(finding?.title).toBe("Reposts rose by 7");
  });

  it("uses the aggregate participation observation when the comparison is unconfirmed", () => {
    const finding = selectOverviewFinding({
      ...defaults,
      data: {
        days: days(2, "unconfirmed"),
        previous: days(1),
        measuredAt: "2026-12-13T17:00:00Z",
        leaders: [],
      },
      repeatAccounts: { regular: 7, active: 87 },
    });
    expect(finding?.title).toBe("7 accounts replied across posts and days");
    expect(finding?.detail).toContain("87 recorded replying accounts");
    expect(finding?.action?.to).toContain("view=audience");
  });

  it("recognizes shared peaks without declaring a winner", () => {
    const finding = selectOverviewFinding({
      ...defaults,
      paid: false,
      data: null,
      replies: { days: [1, null, 3, 0, 3, 0, 1], covered: false },
    });
    expect(finding?.title).toBe("2 days shared the lead for direct replies");
    expect(finding?.detail).toContain("8 recorded");
  });
});
