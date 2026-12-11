import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadResurfacedConversations } from "~/features/analytics/resurfaced-conversations.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const pubkey = "a".repeat(64);
const root = "b".repeat(64);
const reply = "c".repeat(64);
const now = new Date("2026-03-30T12:00:00Z");
const range = new URLSearchParams({ from: "2026-03-28", to: "2026-03-29" });
const start = Date.parse("2026-03-27T22:00:00Z") / 1000;
const end = Date.parse("2026-03-29T21:00:00Z") / 1000;
const sample = {
  id: reply,
  at: start,
  reply: true,
  quote: true,
  excerpt: "Worth rereading",
};
const work = {
  id: root,
  kind: 30023,
  at: start - 60 * 86400,
  excerpt: "Earlier article",
  replies: 1,
  quotes: 1,
  events: 1,
  accounts: 1,
  samples: [sample],
};
const fixture = {
  pubkey,
  start,
  end,
  captured_at: now.toISOString(),
  status: "observed",
  scanned: 1,
  truncated: false,
  works: [work],
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

function mock(body: unknown) {
  vi.mocked(nostrmashRequest).mockResolvedValue({ status: 200, body });
}

const load = () => loadResurfacedConversations(pubkey, "Europe/Riga", range);

describe("older conversation evidence", () => {
  it("retains one signed event that is both a reply and a quote", async () => {
    mock(fixture);
    expect((await load()).source?.works).toEqual([work]);
    const path = vi.mocked(nostrmashRequest).mock.lastCall?.[0] ?? "";
    expect(path).toContain(`start=${start}&end=${end}`);
  });

  it("refuses foreign, out-of-window or inconsistent evidence", async () => {
    for (const body of [
      { ...fixture, pubkey: "d".repeat(64) },
      { ...fixture, start: start + 1 },
      { ...fixture, works: [{ ...work, at: start }] },
      { ...fixture, works: [{ ...work, samples: [{ ...sample, at: end }] }] },
      {
        ...fixture,
        works: [{ ...work, events: 2, samples: [sample, sample] }],
      },
      { ...fixture, works: [{ ...work, accounts: 2 }] },
    ]) {
      mock(body);
      expect((await load()).source).toBeNull();
    }
  });

  it("distinguishes no observed activity from unavailable history", async () => {
    mock({ ...fixture, works: [] });
    expect((await load()).source).toMatchObject({
      status: "observed",
      works: [],
    });
    mock({ ...fixture, works: [], status: "unavailable", scanned: 0 });
    expect((await load()).source).toMatchObject({
      status: "unavailable",
      works: [],
    });
  });
});
