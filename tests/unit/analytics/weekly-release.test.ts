import { beforeEach, describe, expect, it, vi } from "vitest";

import { listWeeklyArchives } from "~/features/analytics/data/weekly-archive.server";
import {
  claimWeeklyAnalytics,
  findWeeklyReview,
  finishWeeklyAnalytics,
  getAnalyticsUser,
  listDueWeeklyAnalytics,
  listPreviousWeeklyReviews,
  saveWeeklyReview,
} from "~/features/analytics/data/weekly-review-store.server";
import {
  parseWeeklyEvidence,
  readWeeklyEvidence,
} from "~/features/analytics/weekly-evidence.server";
import { recoverWeeklyHistory } from "~/features/analytics/weekly-history.server";
import {
  loadAnalyticsTrends,
  loadWeeklyReview,
  sweepWeeklyAnalytics,
} from "~/features/analytics/weekly-review.server";
import {
  earlierWeeklyWindows,
  weeklyDates,
  weeklyWindow,
} from "~/features/analytics/weekly-window.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { isSubscriptionActiveForGating } from "~/features/payments";

vi.mock("~/features/analytics/audience-history.server", () => ({
  captureFollowerObservation: vi.fn(),
}));
vi.mock("~/features/analytics/data/content-catalog.server", () => ({
  listTrackedContentPreviews: vi.fn(),
}));
vi.mock("~/features/analytics/data/follower-history.server", () => ({
  pruneFollowerHistory: vi.fn(),
  readFollowerHistory: vi.fn().mockResolvedValue([]),
}));
vi.mock("~/features/analytics/data/weekly-archive.server", () => ({
  listWeeklyArchives: vi.fn(),
  pruneWeeklyArchives: vi.fn(),
}));
vi.mock("~/features/analytics/data/weekly-review-store.server", () => ({
  claimWeeklyAnalytics: vi.fn(),
  findWeeklyReview: vi.fn(),
  finishWeeklyAnalytics: vi.fn(),
  getAnalyticsUser: vi.fn(),
  hideWeeklyFinding: vi.fn(),
  listDueWeeklyAnalytics: vi.fn(),
  listPreviousWeeklyReviews: vi.fn(),
  listWeeklyDismissals: vi.fn().mockResolvedValue([]),
  pruneWeeklyAnalyticsHistory: vi.fn(),
  requestWeeklyAnalytics: vi.fn(),
  restoreWeeklyDismissals: vi.fn(),
  saveAnalyticsFocus: vi.fn(),
  saveWeeklyReview: vi.fn(),
}));
vi.mock("~/features/analytics/weekly-evidence.server", async () => {
  const actual = await vi.importActual(
    "~/features/analytics/weekly-evidence.server"
  );
  return { ...actual, readWeeklyEvidence: vi.fn() };
});
vi.mock("~/features/analytics/weekly-history.server", async () => {
  const actual = await vi.importActual(
    "~/features/analytics/weekly-history.server"
  );
  return { ...actual, recoverWeeklyHistory: vi.fn() };
});
vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));
vi.mock("~/features/payments", () => ({
  isSubscriptionActiveForGating: vi.fn(),
}));
vi.mock("~/lib/error-logger.server", () => ({
  logInfo: vi.fn(),
  logWarning: vi.fn(),
}));

const pubkey = "a".repeat(64);
const now = new Date("2026-04-06T09:00:00Z");
const current = weeklyWindow("UTC", now);
const covered = { status: "covered" as const, count: 0, items: [] };

function body(window: { start: number; end: number }) {
  return {
    pubkey,
    start: window.start,
    end: window.end,
    revision: "b".repeat(64),
    coverage_start: window.start,
    support_public_attribution: true,
    conversations: covered,
    support: covered,
    measurement: {
      source: "nostrmash",
      dictionary_version: "1",
      projection_version: "weekly-v3",
    },
    measured_at: now.toISOString(),
    coverage: {
      retained_from: window.start,
      conversations_reason: "indexed_scope_confirmed",
      support_reason: "indexed_scope_confirmed",
    },
  };
}

const account = {
  pubkey,
  paid: true,
  timezone: "UTC",
  focus: "highlights" as const,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listWeeklyArchives).mockResolvedValue([]);
  vi.mocked(listPreviousWeeklyReviews).mockResolvedValue([]);
  vi.mocked(getAnalyticsUser).mockResolvedValue({
    npub: pubkey,
    timezone: "UTC",
    analyticsFocus: "highlights",
  });
  vi.mocked(isSubscriptionActiveForGating).mockResolvedValue(true);
  vi.mocked(listDueWeeklyAnalytics).mockResolvedValue([{ id: "user" }]);
  vi.mocked(claimWeeklyAnalytics).mockResolvedValue(now);
  vi.mocked(finishWeeklyAnalytics).mockResolvedValue({ count: 1 });
  vi.mocked(saveWeeklyReview).mockResolvedValue(undefined);
  vi.mocked(recoverWeeklyHistory).mockResolvedValue({
    status: "done",
    checked: 0,
    recovered: 0,
    failed: 0,
  });
  vi.mocked(nostrmashRequest).mockResolvedValue(null);
  vi.mocked(findWeeklyReview).mockImplementation(async (_userId, window) =>
    window.start === current.start
      ? {
          id: "current-review",
          userId: "user",
          isDetailed: true,
          timezone: current.timezone,
          startAt: new Date(current.start * 1000),
          endAt: new Date(current.end * 1000),
          revision: "b".repeat(64),
          checkedAt: now,
          capturedAt: now,
          evidence: body(current),
        }
      : null
  );
});

describe("retained analytics release paths", () => {
  it("opens archived totals for the exact selected week without requesting live evidence", async () => {
    const [old] = earlierWeeklyWindows(current, 8).slice(-1);
    if (!old) throw new Error("expected historical week");
    vi.mocked(listWeeklyArchives).mockResolvedValue([
      {
        start: old.start,
        end: old.end,
        checkedAt: now.toISOString(),
        totals: {
          conversations: "observed",
          support: "covered",
          replies: 20,
          receipts: 1,
          sats: 123,
        },
      },
    ]);

    const date = weeklyDates(old).from;
    for (const view of ["", "audience", "support"]) {
      const report = await loadWeeklyReview(
        "user",
        account,
        new URLSearchParams({ view, period: date }),
        now
      );
      expect(report).toMatchObject({
        dates: weeklyDates(old),
        isHistorical: true,
        archivedAt: now.toISOString(),
        snapshot: null,
        replyCount: 20,
        receiptCount: 1,
        sats: 123,
        receipts: [],
        audience: null,
      });
    }
    expect(findWeeklyReview).not.toHaveBeenCalled();
    expect(readWeeklyEvidence).not.toHaveBeenCalled();
  });

  it("recovers history from a paid background refresh and skips a missing floor", async () => {
    const retained = parseWeeklyEvidence(body(current), pubkey, current);
    if (!retained?.provenance) throw new Error("expected retained evidence");
    vi.mocked(readWeeklyEvidence).mockResolvedValueOnce({
      status: 200,
      evidence: retained,
    });
    await sweepWeeklyAnalytics(now);
    expect(recoverWeeklyHistory).toHaveBeenCalledWith(
      "user",
      pubkey,
      expect.objectContaining({ start: current.start }),
      expect.any(Date),
      current.start
    );

    const {
      measurement: _measurement,
      coverage: _coverage,
      ...pending
    } = body(current);
    const withoutFloor = parseWeeklyEvidence(
      {
        ...pending,
        conversations: { status: "pending", count: null, items: [] },
        support: { status: "pending", count: null, items: [] },
      },
      pubkey,
      current
    );
    if (!withoutFloor) throw new Error("expected pending evidence");
    vi.mocked(readWeeklyEvidence).mockResolvedValueOnce({
      status: 200,
      evidence: withoutFloor,
    });
    await sweepWeeklyAnalytics(now);
    expect(recoverWeeklyHistory).toHaveBeenCalledTimes(1);

    vi.mocked(readWeeklyEvidence).mockResolvedValueOnce({
      status: 404,
      evidence: null,
    });
    await sweepWeeklyAnalytics(now);
    expect(saveWeeklyReview).toHaveBeenCalledTimes(2);
  });

  it("opens four weeks, and six or two when asked, including a week without evidence", async () => {
    const four = await loadAnalyticsTrends(
      "user",
      account,
      new URLSearchParams(),
      now
    );
    const six = await loadAnalyticsTrends(
      "user",
      account,
      new URLSearchParams("weeks=6"),
      now
    );
    const two = await loadAnalyticsTrends(
      "user",
      account,
      new URLSearchParams("weeks=2"),
      now
    );

    expect(four.length).toBe(4);
    expect(six.length).toBe(6);
    expect(two.length).toBe(2);
    expect(four.weeks).toHaveLength(4);
    expect(four.weeks.filter((week) => week.id === null).length).toBe(3);
    expect(four.weeks.some((week) => week.id === "current-review")).toBe(true);
    expect(four.weeks.some((week) => week.provenance !== null)).toBe(true);
  });

  it("uses archived totals after detailed retention and keeps the recent audience comparison", async () => {
    const old = earlierWeeklyWindows(current, 11)[10];
    if (!old) throw new Error("expected an archive window");
    const totals = {
      conversations: "limited" as const,
      support: "observed" as const,
      replies: null,
      receipts: 2,
      sats: 123,
    };
    vi.mocked(listWeeklyArchives).mockResolvedValue([
      { start: old.start, end: old.end, checkedAt: now.toISOString(), totals },
      {
        start: current.start,
        end: current.end,
        checkedAt: now.toISOString(),
        totals,
      },
    ]);

    const trends = await loadAnalyticsTrends(
      "user",
      account,
      new URLSearchParams("weeks=12"),
      now
    );

    expect(trends.weeks).toHaveLength(12);
    expect(trends.comparisonLength).toBe(4);
    expect(listWeeklyArchives).toHaveBeenCalledWith(
      "user",
      pubkey,
      old.start,
      current.end
    );
    expect(trends.weeks[0]).toMatchObject({
      id: null,
      provenance: null,
      archivedAt: now.toISOString(),
      totals,
    });
    expect(trends.weeks.at(-1)).toMatchObject({
      id: "current-review",
      archivedAt: null,
    });
    expect(findWeeklyReview).not.toHaveBeenCalledWith("user", old, null, true);
  });

  it("rejects evidence that fails the window, count, or timestamp checks", () => {
    const item = {
      id: "c".repeat(64),
      at: current.start,
      actor: "d".repeat(64),
      root: "e".repeat(64),
      parent: "f".repeat(64),
      excerpt: "hi",
      parent_excerpt: "parent",
    };
    const observed = {
      ...body(current),
      conversations: { status: "observed" as const, count: 1, items: [item] },
      support: { status: "pending" as const, count: null, items: [] },
    };
    expect(
      parseWeeklyEvidence(
        { ...observed, pubkey: "b".repeat(64) },
        pubkey,
        current
      )
    ).toBeNull();
    expect(
      parseWeeklyEvidence(
        {
          ...body(current),
          coverage_start: current.start + 1,
        },
        pubkey,
        current
      )
    ).toBeNull();
    expect(
      parseWeeklyEvidence(
        {
          ...observed,
          conversations: { status: "observed", count: 0, items: [] },
        },
        pubkey,
        current
      )
    ).toBeNull();
    expect(
      parseWeeklyEvidence(
        {
          ...observed,
          conversations: { status: "observed", count: 2, items: [item] },
        },
        pubkey,
        current
      )
    ).toBeNull();
    expect(
      parseWeeklyEvidence(
        {
          ...observed,
          conversations: {
            status: "observed",
            count: 2,
            items: [item, { ...item }],
          },
        },
        pubkey,
        current
      )
    ).toBeNull();
    expect(
      parseWeeklyEvidence(
        {
          ...observed,
          conversations: {
            status: "observed",
            count: 1,
            items: [{ ...item, at: current.end }],
          },
        },
        pubkey,
        current
      )
    ).toBeNull();
  });
});
