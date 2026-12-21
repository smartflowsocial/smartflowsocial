import { beforeEach, describe, expect, it, vi } from "vitest";

import { captureFollowerObservation } from "~/features/analytics/audience-history.server";
import {
  saveAudienceObservation,
  saveFollowerObservation,
} from "~/features/analytics/data/follower-history.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

const config = vi.hoisted(() => ({
  ANALYTICS_VERSIONED_AUDIENCE_ENABLED: "false",
}));
vi.mock("~/lib/env.server", () => ({ env: config }));
vi.mock("~/features/analytics/data/follower-history.server", () => ({
  saveFollowerObservation: vi.fn(),
  saveAudienceObservation: vi.fn(),
}));
vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const pubkey = "a".repeat(64);
const comparableGraph = {
  version: 1,
  scope_id: "legacy-incoming",
  measurement_generation: 3,
  direction: "incoming",
  coverage: "available",
  measurement: "exact_within_scope",
  continuity: "legacy_v1",
};

function summary(
  count: number,
  availability?: "ready" | "pending" | "unknown"
) {
  return {
    pubkey,
    partial: false,
    stats: { follower_count: count, availability },
  };
}

describe("captureFollowerObservation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    config.ANALYTICS_VERSIONED_AUDIENCE_ENABLED = "false";
  });

  it.each([
    [summary(0, "ready"), 0],
    [summary(24, "ready"), 24],
    [summary(8), 8],
  ] as const)(
    "saves a ready observation or a known positive legacy value",
    async (body, count) => {
      vi.mocked(nostrmashRequest).mockResolvedValue({ status: 200, body });
      await captureFollowerObservation("owner", pubkey);

      expect(nostrmashRequest).toHaveBeenCalledWith(
        `/api/v1/users/${pubkey}/summary?include_recent_notes=false`,
        { timeoutMs: 1800 }
      );
      expect(saveFollowerObservation).toHaveBeenCalledExactlyOnceWith(
        "owner",
        count,
        expect.any(Date)
      );
    }
  );

  it.each([
    summary(0),
    summary(20, "pending"),
    summary(0, "unknown"),
    { ...summary(24, "ready"), partial: true },
    { ...summary(19, "ready"), pubkey: "b".repeat(64) },
    { ...summary(3, "ready"), stats: { availability: "ready" } },
    summary(-1, "ready"),
    null,
  ])("leaves a gap for unresolved or invalid evidence", async (body) => {
    vi.mocked(nostrmashRequest).mockResolvedValue({ status: 200, body });
    await captureFollowerObservation("owner", pubkey);
    expect(saveFollowerObservation).not.toHaveBeenCalled();
  });

  it("keeps unavailable transport responses out of history", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValue({
      status: 503,
      body: summary(1, "ready"),
    });
    await captureFollowerObservation("owner", pubkey);
    expect(saveFollowerObservation).not.toHaveBeenCalled();
  });

  it("keeps a legacy count and a qualified audience field distinct", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValue({
      status: 200,
      body: { ...summary(24, "ready"), audience: { qualified_followers: 7 } },
    });
    await captureFollowerObservation("owner", pubkey);
    expect(saveFollowerObservation).toHaveBeenCalledExactlyOnceWith(
      "owner",
      24,
      expect.any(Date)
    );
  });

  it("makes no versioned request or write unless enabled", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValue({
      status: 200,
      body: summary(2, "ready"),
    });
    await captureFollowerObservation("owner", pubkey);
    expect(nostrmashRequest).toHaveBeenCalledTimes(1);
    expect(saveAudienceObservation).not.toHaveBeenCalled();
  });

  it("stores an observed zero and a separate pending qualified gap with provenance", async () => {
    config.ANALYTICS_VERSIONED_AUDIENCE_ENABLED = "true";
    const observed = {
      status: "ready",
      count: 0,
      observed_at: "2026-12-10T12:15:00Z",
      computed_at: "2026-12-10T12:16:00Z",
      policy: "valid-observed-v1",
    };
    const qualified = {
      status: "pending",
      generation: 7,
      policy: "candidate",
    };
    vi.mocked(nostrmashRequest)
      .mockResolvedValueOnce({ status: 200, body: summary(2, "ready") })
      .mockResolvedValueOnce({
        status: 200,
        body: { version: "local-audience-v1", observed, qualified },
      });
    await captureFollowerObservation("owner", pubkey);
    expect(nostrmashRequest).toHaveBeenNthCalledWith(
      2,
      `/api/v1/profiles/${pubkey}/audience`,
      { timeoutMs: 1800 }
    );
    expect(saveFollowerObservation).toHaveBeenCalledWith(
      "owner",
      2,
      expect.any(Date)
    );
    expect(saveAudienceObservation).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "local-audience-v1",
      expect.any(Date),
      observed,
      qualified
    );
  });

  it("preserves observed evidence if a non-ready qualification response incorrectly includes a count", async () => {
    config.ANALYTICS_VERSIONED_AUDIENCE_ENABLED = "true";
    vi.mocked(nostrmashRequest)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        status: 200,
        body: {
          version: "local-audience-v1",
          observed: { status: "ready", count: 5 },
          qualified: { status: "stale", count: 0 },
        },
      });
    await captureFollowerObservation("owner", pubkey);
    expect(saveFollowerObservation).not.toHaveBeenCalled();
    expect(saveAudienceObservation).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "local-audience-v1",
      expect.any(Date),
      { status: "ready", count: 5 },
      { status: "unavailable", reason: "invalid_metric" }
    );
  });

  it("records explicit gaps if the native path is disabled while preserving a legacy value", async () => {
    config.ANALYTICS_VERSIONED_AUDIENCE_ENABLED = "true";
    vi.mocked(nostrmashRequest)
      .mockResolvedValueOnce({ status: 200, body: summary(12, "ready") })
      .mockResolvedValueOnce({ status: 404, body: null });
    await captureFollowerObservation("owner", pubkey);
    expect(saveFollowerObservation).toHaveBeenCalledWith(
      "owner",
      12,
      expect.any(Date)
    );
    const gap = { status: "unavailable", reason: "audience_read_unavailable" };
    expect(saveAudienceObservation).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "local-audience-v1",
      expect.any(Date),
      gap,
      gap
    );
  });

  it.each([
    { ...comparableGraph, coverage: "partial" },
    { ...comparableGraph, coverage: "outside_retained_window" },
    { ...comparableGraph, coverage: "unavailable" },
    { ...comparableGraph, coverage: "unknown" },
    { ...comparableGraph, coverage: "empty" },
    { ...comparableGraph, direction: "outgoing" },
    { ...comparableGraph, measurement: "observed_subset" },
    { ...comparableGraph, continuity: "break" },
    { ...comparableGraph, continuity: "unknown" },
    { ...comparableGraph, measurement_generation: 0 },
    { ...comparableGraph, version: 2 },
    null,
  ])(
    "holds incomparable graph evidence despite complete enrichment",
    async (graph_coverage) => {
      vi.mocked(nostrmashRequest).mockResolvedValue({
        status: 200,
        body: { ...summary(24, "ready"), graph_coverage },
      });
      await captureFollowerObservation("owner", pubkey);
      expect(saveFollowerObservation).not.toHaveBeenCalled();
    }
  );

  it.each([
    [24, comparableGraph],
    [0, { ...comparableGraph, coverage: "empty" }],
  ] as const)(
    "preserves an exact comparable capture",
    async (count, graph_coverage) => {
      vi.mocked(nostrmashRequest).mockResolvedValue({
        status: 200,
        body: { ...summary(count, "ready"), graph_coverage },
      });
      await captureFollowerObservation("owner", pubkey);
      expect(saveFollowerObservation).toHaveBeenCalledExactlyOnceWith(
        "owner",
        count,
        expect.any(Date)
      );
    }
  );

  it("requires ready stats when the backend supplies a coverage marker", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValue({
      status: 200,
      body: { ...summary(24), graph_coverage: comparableGraph },
    });
    await captureFollowerObservation("owner", pubkey);
    expect(saveFollowerObservation).not.toHaveBeenCalled();
  });
});
