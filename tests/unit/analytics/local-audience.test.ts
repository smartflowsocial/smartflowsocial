import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadFollowerTrends } from "~/features/analytics/follower-trends.server";
import { readLocalAudience } from "~/features/analytics/local-audience.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));
vi.mock("~/features/analytics/data/follower-history.server", () => ({
  readFollowerObservations: async () => [],
}));

const now = new Date("2026-12-20T13:00:00Z");
const key = "a".repeat(64);
const observed = {
  status: "ready",
  count: 3,
  policy: "local-valid-projected-edges-v1",
  observed_at: "2026-12-20T12:59:59.124563Z",
};
const qualified = {
  status: "ready",
  count: 0,
  policy: "local-qualified-genuine-v1/1/scope/seeds",
  generation: 2,
  observed_at: "2026-12-20T12:45:00Z",
  computed_at: "2026-12-20T12:47:00Z",
  expires_at: "2026-12-20T14:45:00Z",
};

function reply(overrides: Record<string, unknown> = {}) {
  vi.mocked(nostrmashRequest).mockResolvedValue({
    status: 200,
    body: {
      version: "local-audience-v1",
      observed,
      qualified,
      follows: 0,
      ...overrides,
    },
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.resetAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("local audience", () => {
  it("preserves qualified and following zeros independently of an observed count", async () => {
    reply();
    expect(await readLocalAudience(key)).toMatchObject({
      observed: 3,
      qualified: 0,
      following: 0,
    });
  });
  it("keeps historical ranges and the saved series independent", async () => {
    reply();
    const earlier = await loadFollowerTrends(
      "owner",
      "UTC",
      new URLSearchParams("through=2026-12-18"),
      now,
      key
    );
    expect(earlier.current).toBeNull();
    expect(nostrmashRequest).not.toHaveBeenCalled();
    const today = await loadFollowerTrends(
      "owner",
      "UTC",
      new URLSearchParams(),
      now,
      key
    );
    expect(today.current?.observed).toBe(3);
    expect(today.points).toEqual([]);
    expect(today.change).toBeNull();
    expect(nostrmashRequest).toHaveBeenCalledWith(
      `/api/v1/profiles/${key}/audience`,
      { timeoutMs: 1200 }
    );
  });
  it.each([
    [{ status: "pending" }, "Updating"],
    [{ status: "unknown" }, "Unknown"],
    [{ status: "stale" }, "Out of date"],
    [{ status: "pending", count: 0 }, "Unavailable"],
    [{ ...qualified, count: 4 }, "Unavailable"],
    [{ ...qualified, policy: "local-qualified-genuine-v1" }, "Unavailable"],
    [{ ...qualified, generation: 0 }, "Unavailable"],
    [{ ...qualified, expires_at: now.toISOString() }, "Out of date"],
    [{ ...qualified, computed_at: "2026-12-20T12:43:00Z" }, "Unavailable"],
  ] as const)(
    "validates qualification independently %j",
    async (q, expected) => {
      reply({ qualified: q, follows: undefined });
      expect(await readLocalAudience(key)).toMatchObject({
        observed: 3,
        qualified: expected,
        following: "Unknown",
      });
    }
  );
  it("rejects unavailable sources and never computes eligibility", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValue(null);
    expect(await readLocalAudience(key)).toMatchObject({
      observed: "Unavailable",
      qualified: "Unavailable",
      following: "Unavailable",
    });
    reply({ observed: { status: "unknown" } });
    expect(await readLocalAudience(key)).toMatchObject({
      observed: "Unknown",
      qualified: "Unavailable",
      following: 0,
    });
  });
});
