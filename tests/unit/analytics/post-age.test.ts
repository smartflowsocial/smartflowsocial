import { describe, expect, it } from "vitest";

import {
  isPostAgeCheckpoint,
  postAgeRows,
  type PostAgeComparison,
  type PostAgePoint,
} from "~/features/analytics/post-age";

const point = (
  hour: number,
  replies: number,
  covered = true
): PostAgePoint => ({
  hour,
  covered,
  replies,
  reactions: 0,
  reposts: 0,
  zaps: 0,
  sats: 0,
});

describe("post age measurements", () => {
  it("keeps empty or unconfirmed zeros out of the curve and stops at known age", () => {
    const series = {
      id: "note",
      created_at: 300,
      format: "text",
      captured_at: null,
      points: [point(1, 0), point(2, 0, false), point(3, 5, false)],
    };
    const rows = postAgeRows({ series, peers: [] }, [], "replies", 48);
    expect(
      rows
        .slice(0, 4)
        .map(({ hour, value, covered }) => ({ hour, value, covered }))
    ).toEqual([
      { hour: 1, value: 0, covered: true },
      { hour: 2, value: null, covered: false },
      { hour: 3, value: 5, covered: false },
      { hour: 4, value: null, covered: false },
    ]);
    expect(rows.at(-1)).toMatchObject({ hour: 48, value: null });
  });

  it("shows a daily curve and requires covered peers at the same age", () => {
    const series = {
      id: "note",
      created_at: 300,
      format: "text",
      captured_at: null,
      points: [point(24, 12), point(48, 16, false), point(720, 30)],
    };
    const curve: PostAgeComparison = {
      series,
      peers: Array.from({ length: 10 }, (_, index) => ({
        ...series,
        id: `earlier-${index}`,
        created_at: 1 + index,
        points: [
          point(24, index + 1),
          point(48, index + 2),
          point(720, 25, index > 0),
        ],
      })),
    };
    const rows = postAgeRows(curve, [], "replies", 720);
    expect(rows).toHaveLength(30);
    expect(rows[0]).toMatchObject({
      hour: 24,
      value: 12,
      typical: 5.5,
      range: [3.25, 7.75],
      peerCount: 10,
    });
    expect(rows[1]).toMatchObject({ hour: 48, value: 16, typical: null });
    expect(rows[2]).toMatchObject({ hour: 72, value: null });
    expect(rows.at(-1)).toMatchObject({
      hour: 720,
      value: 30,
      typical: null,
      peerCount: 9,
    });
  });

  it("preserves archived fixed checkpoints when the new series is unavailable", () => {
    const rows = postAgeRows(
      null,
      [
        {
          ...point(168, 9),
          id: "note",
          created_at: 300,
          format: "text",
          hours: 168,
          captured_at: "2026-12-11T00:00:00Z",
        },
      ],
      "replies",
      720
    );
    expect(rows.filter((row) => row.value !== null)).toMatchObject([
      { hour: 168, value: 9 },
    ]);
    expect([0, 48, 49, 72, 100, 720, 721].map(isPostAgeCheckpoint)).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
  });
});
