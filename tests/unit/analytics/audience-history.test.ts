import { beforeEach, describe, expect, it, vi } from "vitest";

import { captureFollowerObservation } from "~/features/analytics/audience-history.server";
import { saveFollowerObservation } from "~/features/analytics/data/follower-history.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/analytics/data/follower-history.server", () => ({
  saveFollowerObservation: vi.fn(),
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
    vi.clearAllMocks();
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
