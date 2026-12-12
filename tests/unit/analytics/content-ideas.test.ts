import { beforeEach, expect, it, vi } from "vitest";

import {
  loadContentIdeas,
  loadRisingContentTopics,
} from "~/features/analytics/content-ideas.server";
import { readContentPreviews } from "~/features/analytics/content-preview.server";
import { listRecentReuses } from "~/features/analytics/data/content-catalog.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/analytics/content-preview.server", () => ({
  readContentPreviews: vi.fn(),
}));
vi.mock("~/features/analytics/data/content-catalog.server", () => ({
  listRecentReuses: vi.fn(),
}));
vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const pubkey = "a".repeat(64);
const event = "b".repeat(64);
const now = new Date("2026-12-12T12:00:00Z");
const response = (body: unknown) => ({ status: 200, body });

beforeEach(() => vi.resetAllMocks());

it("joins only the requested owner's published reuse and checks the public author", async () => {
  const replay = {
    event_id: event,
    created_at: Math.floor(Date.parse("2026-12-02T03:00:00Z") / 1000),
    performance_percentile: 88.5,
    reply_count: 7,
    zap_msats: 5000,
  };
  vi.mocked(nostrmashRequest).mockResolvedValueOnce(
    response({ pubkey, items: [replay] })
  );
  vi.mocked(listRecentReuses).mockResolvedValueOnce([
    { eventId: event, publishedAt: new Date("2026-12-08T03:00:00Z") },
  ]);
  vi.mocked(readContentPreviews).mockResolvedValueOnce({});
  expect(await loadContentIdeas("owner", pubkey, now)).toMatchObject([
    { event_id: event, ageDays: 10, lastReusedAt: "2026-12-08T03:00:00.000Z" },
  ]);
  expect(listRecentReuses).toHaveBeenCalledExactlyOnceWith("owner", [event]);
  vi.mocked(nostrmashRequest).mockResolvedValueOnce(
    response({ pubkey: event, items: [replay] })
  );
  expect(await loadContentIdeas("owner", pubkey, now)).toBeNull();
  expect(listRecentReuses).toHaveBeenCalledTimes(1);
});

it("requires a familiar emerging topic and reports distinct authors for one completed UTC day", async () => {
  vi.mocked(nostrmashRequest).mockImplementation(async (path) => {
    if (path.includes("/analytics/topics"))
      return response({
        pubkey,
        items: [{ hashtag: "MEMES" }, { hashtag: "garden" }],
      });
    if (path.endsWith("/emerging"))
      return response({
        items: [
          { hashtag: "memes", status: "emerging" },
          { hashtag: "unrelated", status: "emerging" },
          { hashtag: "garden", status: "emerging" },
        ],
      });
    if (path.includes("/memes/"))
      return response({
        hashtag: "memes",
        series: [
          { day: "2026-12-10", authors: 8 },
          { day: "2026-12-11", authors: 12 },
          { day: "2026-12-12", authors: 99 },
        ],
      });
    return response({
      hashtag: "garden",
      series: [{ day: "2026-12-11", authors: 4 }],
    });
  });
  expect(await loadRisingContentTopics(pubkey, now)).toEqual([
    { hashtag: "memes", day: "2026-12-11", authors: 12 },
  ]);
  expect(nostrmashRequest).not.toHaveBeenCalledWith(
    expect.stringContaining("/unrelated/"),
    expect.anything()
  );
});
