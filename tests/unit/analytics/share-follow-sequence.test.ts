import { describe, expect, it, vi } from "vitest";

import { loadShareTimeline } from "~/features/analytics/share-timeline.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const pubkey = "a".repeat(64);
const original = "b".repeat(64);
const share = "c".repeat(64);
const start = 10;
const end = 50;
const timeline = {
  id: original,
  pubkey,
  start,
  end,
  hours: 24,
  outside_retention: false,
  limited: false,
  items: [
    {
      id: share,
      pubkey,
      kind: "quote",
      created_at: 20,
      overlap: false,
      full_window: true,
      replies: 12,
      reactions: 0,
      reposts: 0,
      zaps: 0,
      interactions: 8,
      accounts: 4,
      followers: 6,
    },
  ],
};
const sequence = {
  share,
  status: "covered",
  eligible: 10,
  followed_after: 5,
};

describe("follow sequence evidence", () => {
  it("requests only the selected share in a 24-hour window and keeps exact aggregate counts", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: { ...timeline, follow_sequence: sequence },
    });
    const data = await loadShareTimeline(
      pubkey,
      original,
      start,
      end,
      24,
      null,
      share
    );
    expect(data?.followSequence).toEqual(sequence);
    expect(vi.mocked(nostrmashRequest).mock.lastCall?.[0]).toContain(
      `&follow=${share}`
    );

    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: { ...timeline, hours: 6, follow_sequence: sequence },
    });
    expect(
      (await loadShareTimeline(pubkey, original, start, end, 6, null, share))
        ?.followSequence
    ).toBeNull();
    expect(vi.mocked(nostrmashRequest).mock.lastCall?.[0]).not.toContain(
      "follow="
    );
  });

  it("keeps the timeline usable if ordering is missing or a protected result is returned", async () => {
    for (const follow_sequence of [
      { ...sequence, share: original },
      { ...sequence, followed_after: 9 },
      { ...sequence, eligible: 4, followed_after: 0 },
      { ...sequence, status: "unconfirmed" },
    ]) {
      vi.mocked(nostrmashRequest).mockResolvedValueOnce({
        status: 200,
        body: { ...timeline, follow_sequence },
      });
      const data = await loadShareTimeline(
        pubkey,
        original,
        start,
        end,
        24,
        null,
        share
      );
      expect(data?.items).toHaveLength(1);
      expect(data?.followSequence).toBeNull();
    }
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: {
        ...timeline,
        follow_sequence: {
          ...sequence,
          status: "ordering_unconfirmed",
          eligible: null,
          followed_after: null,
        },
      },
    });
    expect(
      (await loadShareTimeline(pubkey, original, start, end, 24, null, share))
        ?.followSequence?.status
    ).toBe("ordering_unconfirmed");
  });
});
