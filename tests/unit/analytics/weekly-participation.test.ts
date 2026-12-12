import { describe, expect, it } from "vitest";

import {
  compareWeeklyParticipation,
  weeklyParticipation,
} from "~/features/analytics/weekly-participation";
import type { WeeklyEvidence } from "~/features/analytics/weekly-review";
import {
  earlierWeeklyWindows,
  weeklyWindow,
} from "~/features/analytics/weekly-window.server";

const creator = "a".repeat(64);
const window = weeklyWindow("Europe/Riga", new Date("2026-04-06T08:00:00Z"));
const [previous, older] = earlierWeeklyWindows(window, 2);
if (!previous || !older) throw new Error("expected two prior weeks");
const key = (n: number) => n.toString(16).padStart(64, "0");

function evidence(week: typeof window, keys: string[]): WeeklyEvidence {
  const replies = keys.map((actor, index) => ({
    id: key(100 + index),
    root: key(1000),
    parent: key(1000),
    actor,
    at: week.start + index,
    excerpt: "",
    parent_excerpt: "",
  }));
  return {
    pubkey: creator,
    start: week.start,
    end: week.end,
    coverage_start: week.start,
    revision: key(week.start),
    support_public_attribution: true,
    conversations: { status: "covered", count: replies.length, items: replies },
    support: { status: "covered", count: 0, items: [] },
  };
}

describe("weekly public participation", () => {
  it("counts a public account once across replies and zaps and keeps daily counts", () => {
    const data = evidence(window, [key(1), creator]);
    const secondDay = window.days[1]?.startsAt;
    if (!secondDay) throw new Error("expected second day");
    data.support = {
      status: "covered",
      count: 3,
      items: [
        {
          id: key(11),
          at: secondDay,
          sats: 10,
          target: "profile",
          target_id: "",
          public_sender: key(1),
        },
        {
          id: key(12),
          at: secondDay,
          sats: 20,
          target: "profile",
          target_id: "",
          public_sender: key(2),
        },
        {
          id: key(13),
          at: secondDay,
          sats: 100,
          target: "profile",
          target_id: "",
        },
      ],
    };
    const participation = weeklyParticipation(data, window);
    expect(participation?.active.size).toBe(2);
    expect(participation?.daily).toEqual([1, 2, 0, 0, 0, 0, 0]);
    expect(
      weeklyParticipation(
        { ...data, support_public_attribution: false },
        window
      )
    ).toBeNull();
  });

  it("uses the chosen covered lookback and withholds small groups and their complements", () => {
    const all = Array.from({ length: 12 }, (_, index) => key(index + 1));
    const current = evidence(window, all);
    const live = weeklyParticipation(current, window);
    const last = evidence(previous, all.slice(0, 3));
    const earlier = evidence(older, all.slice(3, 6));

    expect(
      compareWeeklyParticipation(live, current, [last, earlier], 1)
    ).toMatchObject({ active: 12, returning: null, firstObserved: null });
    expect(
      compareWeeklyParticipation(live, current, [last, earlier], 2)
    ).toMatchObject({
      active: 12,
      returning: 6,
      firstObserved: 6,
      revisions: [current.revision, last.revision, earlier.revision],
    });
    expect(
      compareWeeklyParticipation(live, current, [last, null], 2)
    ).toBeNull();
  });
});
