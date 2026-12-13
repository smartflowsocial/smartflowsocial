import { describe, expect, it } from "vitest";

import {
  baselineIssue,
  experimentDates,
  experimentInput,
  experimentOutcomeIssue,
  experimentStatistics,
  type ExperimentPost,
} from "~/features/analytics/publishing-experiments";

const timing = experimentInput.parse({
  mode: "timing",
  target: "12",
  slot: "6",
  queue: "queue",
  metric: "reposts",
  format: "text",
});
const freq = experimentInput.parse({
  mode: "frequency",
  target: "7",
  slot: "6",
  queue: "queue",
  metric: "reposts",
  format: "text",
});
const start = new Date("2026-03-23T00:00:00Z");
const point = (
  day: number,
  hour: number,
  value: number | null,
  format: string | null = "text"
): ExperimentPost => ({
  time: new Date(+start + day * 86_400_000 + hour * 3600_000),
  value,
  format,
});

describe("publishing experiments", () => {
  it("uses local calendar windows across a daylight saving transition", () => {
    const dates = experimentDates(
      new Date("2026-03-25T13:00:00Z"),
      "Europe/Riga"
    );
    expect(dates.startsAt.toISOString()).toBe("2026-03-25T22:00:00.000Z");
    expect(dates.endsAt.toISOString()).toBe("2026-04-08T21:00:00.000Z");
    expect((+dates.endsAt - +dates.startsAt) / 3600_000).toBe(14 * 24 - 1);
  });

  it("keeps missing checkpoints and zeros in their correct denominators", () => {
    const posts = Array.from({ length: 10 }, (_, index) =>
      point(index, 6, index === 9 ? 500 : index)
    );
    const stats = experimentStatistics(
      [
        ...posts,
        point(10, 7, null, null),
        point(10, 6, 40, "image"),
        point(11, 12, 12),
      ],
      "text",
      6,
      start,
      "UTC"
    );
    expect(stats).toMatchObject({
      cadence: [7, 6],
      inWindow: [7, 5],
      eligible: 11,
      measured: 10,
      median: 4.5,
      lower: 2.25,
      upper: 6.75,
      withoutLargest: 4,
    });
    expect(
      experimentStatistics(
        [
          ...posts,
          ...Array.from({ length: 3 }, (_, day) => point(day, 9, null, null)),
        ],
        "text",
        6,
        start,
        "UTC"
      ).median
    ).toBeNull();
  });

  it("withholds a result when the creator changed cadence as well as time", () => {
    const baseline = experimentStatistics(
      Array.from({ length: 14 }, (_, day) => point(day, 6, day)),
      "text",
      6,
      start,
      "UTC"
    );
    const comparable = experimentStatistics(
      Array.from({ length: 14 }, (_, day) => point(day, 12, day + 3)),
      "text",
      12,
      start,
      "UTC"
    );
    const drift = {
      ...comparable,
      cadence: [7, 10] as [number, number],
      inWindow: [7, 10] as [number, number],
    };
    expect(baselineIssue(timing, baseline)).toBeNull();
    expect(experimentOutcomeIssue(timing, baseline, comparable)).toBeNull();
    expect(experimentOutcomeIssue(timing, baseline, drift)).toMatch(
      /publishing frequency/
    );
    expect(baselineIssue(freq, baseline)).toMatch(/different number/);
    expect(experimentOutcomeIssue(freq, baseline, drift)).toMatch(
      /publishing frequency/
    );
  });
});
