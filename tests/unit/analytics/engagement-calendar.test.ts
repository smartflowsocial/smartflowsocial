import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  engagementCalendarRequest,
  loadEngagementCalendar,
} from "~/features/analytics/engagement-calendar.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const pubkey = "a".repeat(64);
const now = new Date("2026-03-30T12:00:00Z");
const params = new URLSearchParams({
  from: "2026-03-28",
  to: "2026-03-29",
  day: "2026-03-29",
  metric: "reactions",
});

function fixture() {
  const { bounds, selected, metric } = engagementCalendarRequest(
    "Europe/Riga",
    params,
    now
  );
  return {
    pubkey,
    selected: selected.start,
    metric,
    captured_at: now.toISOString(),
    days: [
      {
        start: bounds[0],
        end: bounds[1],
        count: 0 as number | null,
        status: "covered",
        targets: 0,
      },
      {
        start: bounds[1],
        end: bounds[2],
        count: 7 as number | null,
        status: "observed",
        targets: 1,
      },
    ],
    works: [
      {
        id: "b".repeat(64),
        kind: 1,
        at: Date.parse("2026-02-01") / 1000,
        excerpt: "An older note",
        count: 7,
      },
    ],
  };
}

function mockResponse(body: unknown) {
  vi.mocked(nostrmashRequest).mockResolvedValue({ status: 200, body });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("calendar engagement", () => {
  it("passes exact local boundaries across a 23-hour day", async () => {
    const result = fixture();
    mockResponse(result);
    const calendar = await loadEngagementCalendar(
      pubkey,
      "Europe/Riga",
      params
    );
    expect(calendar.selected).toBe("2026-03-29");
    expect(calendar.measurements?.days.map((day) => day.count)).toEqual([0, 7]);
    expect(calendar.measurements?.works[0]?.excerpt).toBe("An older note");
    const path = vi.mocked(nostrmashRequest).mock.lastCall?.[0] ?? "";
    const query = new URL(path, "https://nostrmash.com").searchParams;
    const [a, b, c] = query.getAll("boundary").map(Number);
    expect(b! - a!).toBe(86400);
    expect(c! - b!).toBe(23 * 3600);
    expect(query.get("day")).toBe(String(b));
  });

  it("falls back to the last complete week when a date is too old or in progress", () => {
    for (const to of ["2026-01-02", "2026-03-30"]) {
      const calendar = engagementCalendarRequest(
        "Europe/Riga",
        new URLSearchParams({ from: "2026-03-01", to, metric: "not-a-metric" }),
        now
      );
      expect(calendar.range.error).not.toBeNull();
      expect(calendar.days).toHaveLength(7);
      expect(calendar.metric).toBe("replies");
    }
  });

  it("keeps missing values separate and drops contradictory source responses", async () => {
    const body = fixture();
    body.days[0] = {
      ...body.days[0]!,
      count: null,
      status: "pending",
    };
    mockResponse(body);
    const load = () => loadEngagementCalendar(pubkey, "Europe/Riga", params);
    expect((await load()).measurements?.days[0]).toMatchObject({
      status: "pending",
      count: null,
    });
    for (const invalid of [
      { ...body, pubkey: "c".repeat(64) },
      { ...body, selected: body.selected + 1 },
      { ...body, works: [{ ...body.works[0], count: 8 }] },
      { ...body, days: [{ ...body.days[0], count: 0 }, body.days[1]] },
      { ...body, days: [...body.days].reverse() },
    ]) {
      mockResponse(invalid);
      expect((await load()).measurements).toBeNull();
    }
  });
});
