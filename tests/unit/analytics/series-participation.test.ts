import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadSeriesParticipation } from "~/features/analytics/series-participation.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const pubkey = "a".repeat(64);
const now = new Date("2026-03-30T12:00:00Z");
const unix = (iso: string) => Date.parse(iso) / 1000;
const start = unix("2026-03-22T22:00:00Z");
const end = unix("2026-03-29T21:00:00Z");
const lookback = unix("2026-03-08T22:00:00Z");
const topics = [
  { hashtag: "one-off", usage_count: 1 },
  { hashtag: "memes", usage_count: 6 },
  { hashtag: "nostr", usage_count: 4 },
];
const fixture = {
  pubkey,
  topic: "memes",
  definition: "series-direct-replies-v1",
  start,
  end,
  lookback_start: lookback,
  captured_at: now.toISOString(),
  status: "covered",
  lookback_status: "covered",
  suppressed: false,
  accounts: 12,
  multiple_notes: 6,
  returning: 5,
  first_observed: 7,
  installment_count: 2,
  installments: [
    { id: "b".repeat(64), at: start - 86400, excerpt: "Part one", replies: 9 },
    { id: "c".repeat(64), at: start, excerpt: "Part two", replies: 9 },
  ],
};

function mock(body: unknown = fixture) {
  vi.mocked(nostrmashRequest).mockImplementation(async (path) => ({
    status: 200,
    body: path.includes("/topics?") ? { pubkey, items: topics } : body,
  }));
}

function requestScope() {
  const request = vi
    .mocked(nostrmashRequest)
    .mock.calls.find(([path]) => path.includes("/series-participation?"));
  return new URL(request?.[0] ?? "/", "https://nostrmash.invalid").searchParams;
}

function load(params: Record<string, string> = { topic: "#MEMES" }) {
  return loadSeriesParticipation(
    pubkey,
    "Europe/Riga",
    new URLSearchParams(params),
    now
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mock();
});

describe("creator series participation", () => {
  it("locks the comparison to its requested earlier hashtag and withholds exposed small groups", async () => {
    const across = {
      prior_topic: "nostr",
      status: "covered",
      accounts: 12,
      prior_accounts: 11,
      returning: 5,
    };
    mock({ ...fixture, across_series: across });
    expect(
      (await load({ topic: "memes", prior_topic: "#Nostr" })).across
    ).toEqual(across);
    expect(requestScope().get("prior_topic")).toBe("nostr");
    mock({
      ...fixture,
      across_series: { ...across, prior_topic: "elsewhere" },
    });
    expect(
      (await load({ topic: "memes", prior_topic: "nostr" })).across
    ).toBeNull();
    mock({ ...fixture, across_series: { ...across, returning: 8 } });
    const small = await load({ topic: "memes", prior_topic: "nostr" });
    expect(small.across).toBeNull();
    expect(small.series?.accounts).toBe(12);
  });

  it("uses the creator’s exact local week through a daylight saving transition", async () => {
    const data = await load();
    expect(data.series).toEqual(fixture);
    expect(Object.fromEntries(requestScope())).toEqual({
      topic: "memes",
      start: String(start),
      end: String(end),
      lookback_start: String(lookback),
    });
    expect((end - start) / 3600).toBe(167);
  });

  it("moves the week and lookback together for the previous view", async () => {
    const previousStart = unix("2026-03-15T22:00:00Z");
    const previousLookback = unix("2026-03-01T22:00:00Z");
    mock({
      ...fixture,
      start: previousStart,
      end: start,
      lookback_start: previousLookback,
    });
    expect(await load({ topic: "memes", week: "previous" })).toMatchObject({
      previous: true,
      lookbackStart: previousLookback,
      series: { start: previousStart, end: start },
    });
  });

  it("suggests repeated hashtags and queries the leading suggestion by default", async () => {
    const data = await load({ topic: "" });
    expect(data.suggestions).toEqual(["memes", "nostr"]);
    expect(data.topic).toBe("memes");
    expect(data.series).toEqual(fixture);
  });

  it("does not query participation for an invalid explicit hashtag", async () => {
    expect(await load({ topic: "123" })).toMatchObject({
      invalid: true,
      topic: "",
      series: null,
    });
    expect(nostrmashRequest).toHaveBeenCalledTimes(1);
  });

  it("retains partial observations and suppressed measurements", async () => {
    mock({
      ...fixture,
      status: "observed",
      lookback_status: "pending",
      returning: null,
      first_observed: null,
    });
    expect((await load()).series).toMatchObject({
      accounts: 12,
      multiple_notes: 6,
      returning: null,
      status: "observed",
    });
    mock({
      ...fixture,
      suppressed: true,
      accounts: null,
      multiple_notes: null,
      returning: null,
      first_observed: null,
      installment_count: null,
      installments: [],
    });
    expect((await load()).series).toMatchObject({
      suppressed: true,
      accounts: null,
      installments: [],
    });
  });

  it("rejects foreign scopes, unconfirmed cohorts, and exposed small groups", async () => {
    for (const mismatch of [
      { pubkey: "d".repeat(64) },
      { topic: "nostr" },
      { lookback_start: lookback - 1 },
      { end: end + 1 },
      { lookback_status: "pending" },
      { multiple_notes: 9 },
      { returning: 9, first_observed: 3 },
      { accounts: 4 },
      { installments: [fixture.installments[0], fixture.installments[0]] },
    ]) {
      mock({ ...fixture, ...mismatch });
      expect((await load()).series).toBeNull();
    }
  });
});
