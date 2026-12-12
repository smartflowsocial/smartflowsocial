import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadContentCohort } from "~/features/analytics/content-cohort.server";

const mocks = vi.hoisted(() => ({ tracked: vi.fn(), request: vi.fn() }));
vi.mock("~/features/analytics/data/content-catalog.server", () => ({
  getTrackedContent: mocks.tracked,
}));
vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: mocks.request,
}));
vi.mock("~/features/analytics/content-preview.server", () => ({
  readContentPreviews: vi.fn().mockResolvedValue({}),
}));

const event = "a".repeat(64);
const pubkey = "b".repeat(64);
const asOf = "2026-12-10T12:00:00Z";
const from = 1_000_000_000;
const body = {
  pubkey,
  event,
  hours: 24,
  metric: "replies",
  format: "same",
  as_of: asOf,
  eligible_from: from,
  eligible_before: from + 90 * 86_400,
  subject_format: "text",
  subject_value: 8,
  subject_captured_at: asOf,
  eligible: 12,
  excluded_uncovered: 2,
  lower_quartile: 2,
  median: 3,
  upper_quartile: 5,
  items: [
    {
      id: "c".repeat(64),
      created_at: from + 3600,
      value: 9,
      captured_at: asOf,
    },
  ],
  next_cursor: "ZXhhbXBsZQ",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tracked.mockResolvedValue({ kind: 1, contentExcerpt: "Example note" });
});

describe("covered Analytics cohorts", () => {
  it("uses the public comparison scope and keeps exact peer values", async () => {
    mocks.request.mockResolvedValueOnce({ status: 200, body });
    const data = await loadContentCohort(
      "account",
      pubkey,
      new URLSearchParams({ event })
    );
    expect(mocks.tracked).toHaveBeenCalledWith("account", event);
    expect(data.cohort).toEqual(body);
    expect(data.title).toBe("Example note");
  });

  it("requires ownership before asking NostrMash about the selected note", async () => {
    mocks.tracked.mockResolvedValueOnce(null);
    await expect(
      loadContentCohort("account", pubkey, new URLSearchParams({ event }))
    ).rejects.toHaveProperty("status", 404);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("shows a positive provisional observation without counting it as a covered checkpoint", async () => {
    const observed = {
      id: event,
      created_at: body.eligible_before,
      format: body.subject_format,
      hours: 24,
      covered: false,
      captured_at: asOf,
      replies: 8,
      reactions: 0,
      reposts: 0,
      zaps: 0,
      sats: 0,
    };
    const cohort = { ...body, subject_value: null, subject_captured_at: null };
    mocks.request
      .mockResolvedValueOnce({ status: 200, body: cohort })
      .mockResolvedValueOnce({
        status: 200,
        body: {
          pubkey,
          selected: event,
          items: [{ ...observed, id: "c".repeat(64), replies: 100 }, observed],
        },
      })
      .mockResolvedValueOnce({
        status: 200,
        body: {
          pubkey,
          series: {
            id: event,
            created_at: observed.created_at,
            format: observed.format,
            captured_at: "2026-12-10T12:15:00Z",
            points: [{ ...observed, hour: 24, replies: 7 }],
          },
          peers: [],
        },
      });
    const data = await loadContentCohort(
      "account",
      pubkey,
      new URLSearchParams({ event })
    );
    expect(data.cohort).toEqual(cohort);
    expect(data.observed).toEqual({
      value: 7,
      capturedAt: "2026-12-10T12:15:00Z",
    });

    mocks.request
      .mockResolvedValueOnce({ status: 200, body: cohort })
      .mockResolvedValueOnce({
        status: 200,
        body: { pubkey, selected: event, items: [{ ...observed, replies: 0 }] },
      });
    const pending = await loadContentCohort(
      "account",
      pubkey,
      new URLSearchParams({ event })
    );
    expect(pending.observed).toBeNull();
  });

  it.each([
    ["another author", { pubkey: "d".repeat(64) }],
    ["a duplicate note", { items: [body.items[0], body.items[0]] }],
    ["an undersized sample with quartiles", { eligible: 9 }],
  ])("rejects %s", async (_label, change) => {
    mocks.request.mockResolvedValueOnce({
      status: 200,
      body: { ...body, ...change },
    });
    await expect(
      loadContentCohort("account", pubkey, new URLSearchParams({ event }))
    ).resolves.toHaveProperty("cohort", null);
  });
});
