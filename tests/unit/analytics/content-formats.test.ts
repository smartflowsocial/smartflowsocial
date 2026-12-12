import { describe, expect, it, vi } from "vitest";

import {
  loadAnalyticsPolls,
  readAnalyticsPublicBookmarks,
} from "~/features/analytics/content-formats.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const author = "a".repeat(64);
const event = "b".repeat(64);
const other = "c".repeat(64);

describe("public format evidence", () => {
  it("keeps multi-choice counts separate from unique respondents and validates ownership", async () => {
    const report = {
      event_id: event,
      author,
      question: "Next topic?",
      created_at: 1700000000,
      multiple: true,
      status: "observed",
      voters: 2,
      measured_at: "2026-12-12T10:15:00Z",
      scope_relays: ["wss://source.example"],
      options: [
        { id: "one", label: "Topic one", votes: 2 },
        { id: "two", label: "Topic two", votes: 1 },
      ],
    };
    vi.mocked(nostrmashRequest).mockImplementation(async (path) =>
      path.includes("/authors/")
        ? {
            status: 200,
            body: {
              events: [
                {
                  id: event,
                  pubkey: author,
                  kind: 1068,
                  content: report.question,
                  tags: [],
                  created_at: report.created_at,
                },
              ],
            },
          }
        : { status: 200, body: report }
    );
    await expect(
      loadAnalyticsPolls(author, new URLSearchParams({ poll: event }))
    ).resolves.toMatchObject({
      items: [{ id: event }],
      result: { voters: 2, options: report.options },
    });
    await expect(
      loadAnalyticsPolls(other, new URLSearchParams({ poll: event }))
    ).resolves.toMatchObject({ items: [], result: null });
    report.multiple = false;
    await expect(
      loadAnalyticsPolls(author, new URLSearchParams({ poll: event }))
    ).resolves.toMatchObject({ result: null });
  });

  it("keeps indexed zero bookmarks distinct from unavailable evidence", async () => {
    vi.mocked(nostrmashRequest)
      .mockResolvedValueOnce({
        status: 200,
        body: {
          event_id: event,
          count: 0,
          measured_at: "2026-12-12T10:15:00Z",
          projected_at: null,
          measurement: {
            source: "nostrmash",
            dictionary_version: "1",
            projection_version: "public-bookmarks-v1",
          },
        },
      })
      .mockResolvedValueOnce({ status: 404, body: null });
    await expect(readAnalyticsPublicBookmarks(event)).resolves.toMatchObject({
      count: 0,
    });
    await expect(readAnalyticsPublicBookmarks(event)).resolves.toBeNull();
    await expect(readAnalyticsPublicBookmarks("invalid")).resolves.toBeNull();
  });

  it("preserves poll pagination and avoids requesting an invalid selection", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: { events: [], next_cursor: "older" },
    });
    await expect(
      loadAnalyticsPolls(
        author,
        new URLSearchParams({ cursor: "previous", poll: "invalid" })
      )
    ).resolves.toMatchObject({
      cursor: "previous",
      next: "older",
      selection: null,
      result: null,
    });
    expect(nostrmashRequest).toHaveBeenLastCalledWith(
      `/api/v1/authors/${author}/events?kind=1068&limit=24&cursor=previous`,
      expect.any(Object)
    );
  });
});
