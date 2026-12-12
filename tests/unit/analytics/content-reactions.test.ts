import { describe, expect, it, vi } from "vitest";

import { readContentReactionBreakdown } from "~/features/analytics/content-insights.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const event = "a".repeat(64);
const rows = [
  { content: ":test:", count: 1 },
  { content: "😂", count: 3 },
  { content: "+", count: 2 },
  { content: "-", count: 1 },
  { content: "other", count: 1 },
];

function reply(body: Record<string, unknown>) {
  vi.mocked(nostrmashRequest).mockResolvedValueOnce({
    status: 200,
    body: {
      event_id: event,
      reaction_count: 8,
      reaction_breakdown: rows,
      ...body,
    },
  });
  return readContentReactionBreakdown(event, false);
}

describe("NostrMash reaction breakdown", () => {
  it("preserves indexed reaction types and sorts them by count", async () => {
    await expect(reply({})).resolves.toMatchObject({
      total: 8,
      included: 8,
      rows: [rows[1], rows[2], rows[0], rows[3], rows[4]],
    });
    expect(nostrmashRequest).toHaveBeenCalledWith(
      `/api/v1/events/${event}/counts`,
      { timeoutMs: 1200 }
    );
  });

  it("returns the accounted subtotal when the source has fewer classified events", async () => {
    await expect(reply({ reaction_count: 12 })).resolves.toMatchObject({
      total: 12,
      included: 8,
    });
  });

  it.each([
    ["the wrong event", { event_id: "b".repeat(64) }],
    ["a subtotal above the total", { reaction_count: 6 }],
    ["a missing breakdown", { reaction_breakdown: undefined }],
    ["duplicate types", { reaction_breakdown: [rows[0], rows[0]] }],
    ["invalid counts", { reaction_breakdown: [{ content: "+", count: 0 }] }],
  ])("rejects %s", async (_label, body) => {
    await expect(reply(body)).resolves.toBeNull();
  });

  it("requires a saved NostrMash zero before displaying an empty breakdown", async () => {
    const empty = { event_id: event, reaction_count: 0 };
    await expect(
      reply({ ...empty, reaction_breakdown: undefined })
    ).resolves.toBeNull();
    vi.mocked(nostrmashRequest).mockResolvedValueOnce({
      status: 200,
      body: empty,
    });
    await expect(
      readContentReactionBreakdown(event, true)
    ).resolves.toMatchObject({
      total: 0,
      included: 0,
      rows: [],
    });
  });

  it("leaves the breakdown unavailable when the source cannot answer", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValueOnce(null);
    await expect(
      readContentReactionBreakdown(event, false)
    ).resolves.toBeNull();
  });
});
