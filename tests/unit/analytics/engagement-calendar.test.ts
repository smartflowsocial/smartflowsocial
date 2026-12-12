import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  readEngagementDays,
  saveEngagementDays,
} from "~/features/analytics/data/engagement-history.server";
import {
  engagementCalendarRequest,
  loadEngagementCalendar,
} from "~/features/analytics/engagement-calendar.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));
vi.mock("~/features/analytics/data/engagement-history.server", () => ({
  readEngagementDays: vi.fn(),
  saveEngagementDays: vi.fn(),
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
  vi.resetAllMocks();
  vi.mocked(readEngagementDays).mockResolvedValue([]);
  vi.mocked(saveEngagementDays).mockResolvedValue(undefined);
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
      "viewer",
      pubkey,
      "Europe/Riga",
      params
    );
    expect(calendar.selected).toBe("2026-03-29");
    expect(calendar.days.map((day) => day.count)).toEqual([0, 7]);
    expect(calendar.works?.[0]?.excerpt).toBe("An older note");
    expect(saveEngagementDays).toHaveBeenCalledWith(
      "viewer",
      pubkey,
      "reactions",
      "Europe/Riga",
      result
    );
    const path = vi.mocked(nostrmashRequest).mock.lastCall?.[0] ?? "";
    const query = new URL(path, "https://nostrmash.com").searchParams;
    const [a, b, c] = query.getAll("boundary").map(Number);
    expect(b! - a!).toBe(86400);
    expect(c! - b!).toBe(23 * 3600);
    expect(query.get("day")).toBe(String(b));
  });

  it("falls back to the last complete week when dates are reversed or in progress", () => {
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
    const load = () =>
      loadEngagementCalendar("viewer", pubkey, "Europe/Riga", params);
    expect((await load()).days[0]).toMatchObject({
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
      const calendar = await load();
      expect(calendar.days.every((day) => day.count === null)).toBe(true);
      expect(calendar.works).toBeNull();
    }
  });

  it("serves older dates from exact saved boundaries without contacting NostrMash", async () => {
    const historical = new URLSearchParams({
      from: "2025-03-30",
      to: "2025-03-31",
      day: "2025-03-30",
      metric: "sats",
    });
    const { bounds } = engagementCalendarRequest(
      "Europe/Riga",
      historical,
      now
    );
    const [start, end] = bounds as [number, number];
    vi.mocked(readEngagementDays).mockResolvedValue([
      {
        startAt: new Date(start * 1000),
        endAt: new Date(end * 1000),
        count: 125n,
        targets: 2,
        covered: false,
        capturedAt: new Date("2025-04-04T03:00:00Z"),
        correctedAt: new Date("2025-04-04T03:00:00Z"),
      },
      {
        startAt: new Date(end * 1000 + 3600000),
        endAt: new Date((end + 86400) * 1000),
        count: 999n,
        targets: 1,
        covered: true,
        capturedAt: new Date("2025-04-02T03:00:00Z"),
        correctedAt: null,
      },
    ]);
    const calendar = await loadEngagementCalendar(
      "viewer",
      pubkey,
      "Europe/Riga",
      historical,
      now
    );
    expect(calendar.days).toMatchObject([
      {
        count: 125,
        status: "observed",
        source: "archive",
        correctedAt: "2025-04-04T03:00:00.000Z",
      },
      { count: null, status: "unavailable", source: null },
    ]);
    expect(calendar.works).toBeNull();
    expect(nostrmashRequest).not.toHaveBeenCalled();
    expect(saveEngagementDays).not.toHaveBeenCalled();
  });

  it("keeps a confirmed saved zero through a weaker live read and on a source outage", async () => {
    const result = fixture();
    const day = result.days[1]!;
    vi.mocked(readEngagementDays).mockResolvedValue([
      {
        startAt: new Date(day.start! * 1000),
        endAt: new Date(day.end! * 1000),
        count: 0n,
        targets: 0,
        covered: true,
        capturedAt: new Date("2026-03-30T10:00:00Z"),
        correctedAt: null,
      },
    ]);
    const load = () =>
      loadEngagementCalendar("viewer", pubkey, "Europe/Riga", params, now);
    mockResponse(result);
    const weaker = await load();
    expect(weaker.days[1]).toMatchObject({
      count: 0,
      status: "covered",
      source: "archive",
    });
    expect(weaker.works).toBeNull();
    vi.mocked(nostrmashRequest).mockResolvedValue(null);
    const outage = await load();
    expect(outage.days[1]).toEqual(weaker.days[1]);
  });

  it("requests only the live part of a mixed range and never attaches other days' details", async () => {
    const mixed = new URLSearchParams({
      from: "2026-02-27",
      to: "2026-02-28",
      day: "2026-02-27",
      metric: "replies",
    });
    const { bounds } = engagementCalendarRequest("Europe/Riga", mixed, now);
    const [old, recent, end] = bounds as [number, number, number];
    vi.mocked(readEngagementDays).mockResolvedValue([
      {
        startAt: new Date(old * 1000),
        endAt: new Date(recent * 1000),
        covered: true,
        count: 15n,
        targets: 3,
        capturedAt: new Date("2026-03-07T10:00:00Z"),
        correctedAt: null,
      },
    ]);
    mockResponse({
      ...fixture(),
      metric: "replies",
      selected: recent,
      days: [{ start: recent, end, status: "observed", count: 7, targets: 1 }],
    });

    const calendar = await loadEngagementCalendar(
      "viewer",
      pubkey,
      "Europe/Riga",
      mixed,
      now
    );
    expect(calendar.days).toMatchObject([
      { count: 15, source: "archive" },
      { count: 7, source: "live" },
    ]);
    expect(calendar.works).toBeNull();
    const path = vi.mocked(nostrmashRequest).mock.lastCall?.[0] ?? "";
    expect(
      new URL(path, "https://nostrmash.example").searchParams.getAll("boundary")
    ).toEqual([recent, end].map(String));
  });
});
