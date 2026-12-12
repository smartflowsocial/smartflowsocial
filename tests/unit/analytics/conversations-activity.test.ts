import { describe, expect, it, vi } from "vitest";

import { loadConversationActivity } from "~/features/analytics/conversations-activity.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

describe("indexed conversation branches", () => {
  it("deduplicates notifications and attaches the signed quoted note", async () => {
    const creator = "a".repeat(64);
    const actor = "b".repeat(64);
    const id = "c".repeat(64);
    const root = "d".repeat(64);
    const at = Date.parse("2026-11-30T12:00:00Z") / 1000;
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: {
        pubkey: creator,
        notifications: ["mention", "quote"].map((type) => ({
          type,
          event_id: id,
          actor_pubkey: actor,
          created_at: at,
        })),
      },
    });
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: {
        events: [
          {
            id,
            pubkey: actor,
            kind: 1,
            content: "An older conversation",
            tags: [["q", root]],
          },
        ],
      },
    });
    const report = await loadConversationActivity(
      creator,
      "UTC",
      new URLSearchParams("from=2026-11-30&to=2026-12-06")
    );
    expect(report.items).toEqual([
      {
        id,
        at,
        actor,
        excerpt: "An older conversation",
        type: "quote",
        root,
        parent: null,
      },
    ]);
    expect(nostrmashRequest).toHaveBeenLastCalledWith("/api/v1/events/batch", {
      body: JSON.stringify({ ids: [id] }),
      method: "POST",
      timeoutMs: 1200,
    });
  });
});
