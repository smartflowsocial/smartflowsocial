import { describe, expect, it, vi } from "vitest";

import { comparePostSnapshot } from "~/features/analytics/post-parity.server";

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
  });
});
