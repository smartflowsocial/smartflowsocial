import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  readAudienceObservations,
  readFollowerObservations,
} from "~/features/analytics/data/follower-history.server";
import { followerComparisonHeld } from "~/features/analytics/follower-comparison.server";
import { loadFollowerTrends } from "~/features/analytics/follower-trends.server";

const config = vi.hoisted(() => ({
  ANALYTICS_VERSIONED_AUDIENCE_ENABLED: "false",
}));
vi.mock("~/lib/env.server", () => ({ env: config }));
vi.mock("~/features/analytics/data/follower-history.server", () => ({
  readAudienceObservations: vi.fn(),
  readFollowerObservations: vi.fn(),
}));

const now = new Date("2026-10-28T15:00:00Z");
const timezone = "Europe/Riga";
const read = (params = "") =>
  loadFollowerTrends("owner", timezone, new URLSearchParams(params), now);

beforeEach(() => {
  vi.resetAllMocks();
  config.ANALYTICS_VERSIONED_AUDIENCE_ENABLED = "false";
  vi.mocked(readFollowerObservations).mockResolvedValue([]);
});

describe("follower trends", () => {
  it("does not query or display versioned history by default", async () => {
    expect((await read()).audiencePoints).toBeNull();
    expect(readAudienceObservations).not.toHaveBeenCalled();
  });

  it("displays separate last daily evidence without inheriting legacy counts", async () => {
    config.ANALYTICS_VERSIONED_AUDIENCE_ENABLED = "true";
    vi.mocked(readFollowerObservations).mockResolvedValue([
      { checkedAt: new Date("2026-10-25T18:30:00Z"), count: 40 },
    ]);
    vi.mocked(readAudienceObservations).mockResolvedValue([
      {
        checkedAt: new Date("2026-10-24T22:30:00Z"),
        observed: { status: "ready", count: 15 },
        qualified: { status: "ready", count: 11 },
      },
      {
        checkedAt: new Date("2026-10-25T18:30:00Z"),
        observed: { status: "ready", count: 0 },
        qualified: { status: "pending", generation: 3 },
      },
      {
        checkedAt: new Date("2026-10-27T18:00:00Z"),
        observed: { status: "unavailable", reason: "edge_budget" },
        qualified: { status: "stale", count: 0 },
      },
    ]);
    const result = await read("days=30&through=2026-10-27");
    expect(readAudienceObservations).toHaveBeenCalledExactlyOnceWith(
      "owner",
      new Date("2026-09-27T21:00:00Z"),
      new Date("2026-10-27T22:00:00Z")
    );
    expect(result.audiencePoints).toMatchObject([
      {
        checkedAt: "2026-10-25T18:30:00.000Z",
        observed: { status: "ready", count: 0 },
        qualified: { status: "pending", generation: 3 },
      },
      {
        checkedAt: "2026-10-27T18:00:00.000Z",
        observed: { status: "unavailable", reason: "edge_budget" },
        qualified: { status: "unavailable", reason: "invalid_metric" },
      },
    ]);
    expect(result.audiencePoints?.[0]?.qualified).not.toHaveProperty("count");
    expect(result.audiencePoints?.[1]?.observed).not.toHaveProperty("count");
    expect(result.audiencePoints?.[1]?.qualified).not.toHaveProperty("count");
    expect(result.points).toHaveLength(1);
    expect(result.latest?.count).toBe(40);
    expect(result.change).toBeNull();
  });

  it("uses the last snapshot on each local day and leaves missing days at their real distance", async () => {
    vi.mocked(readFollowerObservations).mockResolvedValue([
      { checkedAt: new Date("2026-10-24T22:30:00Z"), count: 15 },
      { checkedAt: new Date("2026-10-25T18:30:00Z"), count: 31 },
      { checkedAt: new Date("2026-10-27T18:00:00Z"), count: 28 },
    ]);

    const result = await read("days=30&through=2026-10-27");
    expect(readFollowerObservations).toHaveBeenCalledWith(
      "owner",
      new Date("2026-09-27T21:00:00Z"),
      new Date("2026-10-27T22:00:00Z")
    );
    expect(result.points).toMatchObject([
      { index: 27, count: 31, checkedAt: "2026-10-25T18:30:00.000Z" },
      { index: 29, count: 28, checkedAt: "2026-10-27T18:00:00.000Z" },
    ]);
    expect(result.change).toBe(-3);
    expect(result.previous).toBe("2026-09-27");
    expect(result.next).toBe("2026-10-28");
  });

  it("keeps a saved zero and waits for a second observed day before reporting change", async () => {
    vi.mocked(readFollowerObservations).mockResolvedValueOnce([
      { checkedAt: new Date("2026-10-28T07:00:00Z"), count: 0 },
    ]);
    const single = await read("days=365");
    expect(single).toMatchObject({
      length: 365,
      latest: { count: 0 },
      change: null,
      next: null,
    });
    expect(readFollowerObservations).toHaveBeenCalledWith(
      "owner",
      new Date("2025-10-28T22:00:00Z"),
      new Date(+now + 1)
    );
    expect(await read()).toMatchObject({
      latest: null,
      change: null,
      points: [],
    });
  });

  it("uses today's observations from the latest Audience review", async () => {
    vi.mocked(readFollowerObservations).mockResolvedValueOnce([
      { checkedAt: new Date("2026-10-28T07:00:00Z"), count: 25 },
    ]);
    expect(await read("period=2026-10-19")).toMatchObject({
      through: "2026-10-28",
      latest: { count: 25 },
    });
    expect(await read("period=2026-10-19&through=2026-10-25")).toMatchObject({
      through: "2026-10-25",
      latest: null,
    });
  });

  it("defaults to an earlier review's end and handles invalid or future end dates", async () => {
    for (const date of ["2026-02-31", "2026-12-01", ""]) {
      expect(
        await read(`period=2026-10-12&days=-300&through=${date}`)
      ).toMatchObject({
        invalidDate: true,
        through: "2026-10-18",
        length: 30,
      });
    }
    const historical = await read("period=2026-10-12&days=90");
    expect(historical).toMatchObject({
      invalidDate: false,
      through: "2026-10-18",
      length: 90,
    });
    expect(readFollowerObservations).toHaveBeenLastCalledWith(
      "owner",
      new Date("2026-07-20T21:00:00Z"),
      new Date("2026-10-18T21:00:00Z")
    );
  });

  it.each(["2026-12-15T23:59:59Z", "2026-12-16T00:00:00Z"])(
    "preserves observations without a reset or expansion delta from %s",
    async (stamp) => {
      vi.mocked(readFollowerObservations).mockResolvedValueOnce([
        { checkedAt: new Date(stamp), count: 900 },
        { checkedAt: new Date("2026-12-20T13:00:00Z"), count: 0 },
      ]);
      const result = await loadFollowerTrends(
        "owner",
        timezone,
        new URLSearchParams(),
        new Date("2026-12-21T02:00:00Z")
      );
      expect(result.points.map((p) => p.count)).toEqual([900, 0]);
      expect(result.comparisonHeld).toBe(true);
      expect(result.change).toBeNull();
    }
  );
  it("keeps the public reset boundary independent of viewer timezone and custom backends", () => {
    const before = [{ checkedAt: new Date("2026-12-15T23:59:59.999Z") }];
    const reset = [{ checkedAt: new Date("2026-12-16T00:00:00Z") }];
    expect(followerComparisonHeld(before, "https://api.nostrmash.com/")).toBe(
      false
    );
    expect(followerComparisonHeld(reset, "https://api.nostrmash.com/")).toBe(
      true
    );
    expect(followerComparisonHeld(reset, "https://example.invalid")).toBe(
      false
    );
  });
});
