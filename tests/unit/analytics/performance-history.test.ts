import { describe, expect, it, vi } from "vitest";

import { loadPerformanceHistory } from "~/features/analytics/weekly-performance.server";
import {
  earlierWeeklyWindows,
  weeklyWindow,
} from "~/features/analytics/weekly-window.server";

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("~/lib/prisma.server", () => ({
  prisma: { analyticsPerformanceWeek: { findMany } },
}));
vi.mock("~/features/analytics/content-preview.server", () => ({
  readContentPreviews: vi.fn(),
}));

const account = { pubkey: "a".repeat(64), paid: true };
const current = weeklyWindow("Europe/Riga", new Date("2026-03-30T10:00:00Z"));
const windows = [current, ...earlierWeeklyWindows(current, 1)];

function captured(
  index: number,
  reposts: number,
  relay = "wss://relay.example"
) {
  const window = windows[index]!;
  return {
    startAt: new Date(window.start * 1000),
    endAt: new Date(window.end * 1000),
    timezone: window.timezone,
    projection: {
      pubkey: account.pubkey,
      definition: "creator-performance-v1",
      measured_at: new Date(window.end * 1000).toISOString(),
      retained_from: window.start,
      relays: [relay],
      leaders: [],
      days: window.days.map((day, i) => ({
        start: day.startsAt,
        end: window.days[i + 1]?.startsAt ?? window.end,
        interactions: reposts,
        posts: 1,
        replies: 0,
        reactions: 0,
        reposts,
        coverage: "covered",
      })),
    },
  };
}

describe("paid performance history", () => {
  it("uses the archived local bounds and compares covered weeks", async () => {
    findMany.mockResolvedValue([captured(0, 3), captured(1, 1)]);
    const history = await loadPerformanceHistory("owner", account, windows, 1);
    expect(history?.reposts).toMatchObject({
      currentTotal: 21,
      formerTotal: 7,
      change: 14,
    });
    expect(findMany.mock.lastCall?.at(0)).toMatchObject({
      where: { userId: "owner", pubkey: account.pubkey, detailed: true },
    });
  });

  it("preserves observed totals across relay changes or missing captures", async () => {
    findMany.mockResolvedValue([
      captured(0, 3),
      captured(1, 1, "wss://other.example"),
    ]);
    let history = await loadPerformanceHistory("owner", account, windows, 1);
    expect(history?.reposts).toMatchObject({
      currentTotal: 21,
      formerTotal: 7,
      change: null,
    });
    findMany.mockResolvedValue([captured(0, 3)]);
    history = await loadPerformanceHistory("owner", account, windows, 1);
    expect(history?.reposts).toMatchObject({
      currentTotal: 21,
      formerTotal: null,
      change: null,
    });
  });

  it("does not read the archive for free accounts", async () => {
    findMany.mockClear();
    expect(
      await loadPerformanceHistory(
        "owner",
        { ...account, paid: false },
        windows,
        1
      )
    ).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });
});
