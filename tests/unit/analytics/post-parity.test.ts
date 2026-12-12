import { describe, expect, it, vi } from "vitest";

import {
  comparePostSnapshot,
  probePostParity,
} from "~/features/analytics/post-parity.server";
import { createNostrMashAnalyticsClient } from "~/features/nostrmash/api.server";
import { logWarning } from "~/lib/error-logger.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  createNostrMashAnalyticsClient: vi.fn(),
}));
vi.mock("~/lib/error-logger.server", () => ({ logWarning: vi.fn() }));

const sample = {
  eventId: "a".repeat(64),
  counts: {
    reactionCount: 6,
    replyCount: 2,
    repostCount: 1,
    zapCount: 1,
    zapMsats: 101n,
  },
};

function source(counts = sample.counts, rechecked = sample.counts) {
  return {
    readCounts: vi.fn().mockResolvedValue(counts),
    readNoteSummary: vi.fn().mockResolvedValue({ counts: rechecked }),
  };
}

describe("post count parity", () => {
  it("compares the same saved note against the counts route and repeated summary", async () => {
    const client = source();
    expect(await comparePostSnapshot(sample, client)).toEqual({
      status: "matched",
    });
    expect(client.readCounts).toHaveBeenCalledWith(sample.eventId);
    expect(client.readNoteSummary).toHaveBeenCalledWith(sample.eventId);
  });

  it("reports all differing metrics at exact millisat precision", async () => {
    const client = source({
      ...sample.counts,
      reactionCount: 7,
      zapMsats: 100n,
    });
    expect(await comparePostSnapshot(sample, client)).toEqual({
      status: "different",
      metrics: ["reactions", "msats"],
    });
  });

  it("excludes engagement changes seen during a check and missing measurements", async () => {
    const changed = { ...sample.counts, replyCount: 3 };
    expect(await comparePostSnapshot(sample, source(changed, changed))).toEqual(
      {
        status: "changed_during_check",
      }
    );
    const missing = source();
    missing.readCounts.mockResolvedValue(null);
    expect(await comparePostSnapshot(sample, missing)).toEqual({
      status: "unavailable",
    });
    expect(missing.readNoteSummary).not.toHaveBeenCalled();
    const unchecked = source();
    unchecked.readNoteSummary.mockResolvedValue({ counts: null });
    expect(await comparePostSnapshot(sample, unchecked)).toEqual({
      status: "unavailable",
    });
  });

  it("records a disagreement and an unavailable probe without the full note id", async () => {
    const client = source({ ...sample.counts, repostCount: 4 });
    vi.mocked(createNostrMashAnalyticsClient).mockReturnValue(
      client as unknown as ReturnType<typeof createNostrMashAnalyticsClient>
    );
    await probePostParity(sample);
    expect(logWarning).toHaveBeenCalledWith(
      "Analytics note count endpoints disagreed",
      { note: "a".repeat(12), metrics: ["reposts"] }
    );

    const rejected = {
      readCounts: vi.fn().mockRejectedValue(new Error("timeout")),
      readNoteSummary: vi.fn(),
    };
    vi.mocked(createNostrMashAnalyticsClient).mockReturnValue(
      rejected as unknown as ReturnType<typeof createNostrMashAnalyticsClient>
    );
    await probePostParity(sample);
    expect(logWarning).toHaveBeenCalledTimes(1);
  });
});
