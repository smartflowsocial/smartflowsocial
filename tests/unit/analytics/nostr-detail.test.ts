import { describe, expect, it, vi } from "vitest";

import {
  readAnalyticsThread,
  readAnalyticsZapGoal,
} from "~/features/analytics/nostr-detail.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const id = "a".repeat(64);
const author = "b".repeat(64);

describe("NostrMash Analytics detail", () => {
  it("keeps an indexed zero and rejects depth from an inconsistent thread", async () => {
    const root = {
      root_event_id: id,
      reply_count: 0,
      participant_count: 1,
      max_depth: 0,
      last_activity_at: 1796983200,
    };
    vi.mocked(nostrmashRequest)
      .mockResolvedValueOnce({ status: 200, body: root })
      .mockResolvedValueOnce({ status: 200, body: { ...root, max_depth: 2 } });
    await expect(readAnalyticsThread(id)).resolves.toEqual(root);
    await expect(readAnalyticsThread(id)).resolves.toBeNull();
  });

  it("shows goal totals only for the selected work and creator", async () => {
    const goal = {
      event_id: id,
      author,
      amount_msats: 1234500,
      raised_sats: 0,
    };
    vi.mocked(nostrmashRequest)
      .mockResolvedValueOnce({ status: 200, body: goal })
      .mockResolvedValueOnce({ status: 200, body: { ...goal, author: id } })
      .mockResolvedValueOnce({ status: 404, body: null });
    await expect(readAnalyticsZapGoal(id, author)).resolves.toEqual(goal);
    await expect(readAnalyticsZapGoal(id, author)).resolves.toBeNull();
    await expect(readAnalyticsZapGoal(id, author)).resolves.toBeNull();
  });
});
