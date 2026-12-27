import { beforeEach, describe, expect, it, vi } from "vitest";

import { pruneVersionedAudienceHistory } from "~/features/analytics/audience-retention.server";
import { pruneMobileVitals } from "~/features/analytics/data/analytics-quality.server";
import { listTrackedContentPreviews } from "~/features/analytics/data/content-catalog.server";
import { captureFollowerActivitySnapshot } from "~/features/analytics/data/follower-activity-archive.server";
import { listWeeklyArchives } from "~/features/analytics/data/weekly-archive.server";
import {
  claimWeeklyAnalytics,
  findPreviousWeeklyRevision,
  findWeeklyReview,
  finishWeeklyAnalytics,
  getAnalyticsUser,
  listDueWeeklyAnalytics,
  listPreviousWeeklyReviews,
  nextWeeklyCheckAt,
  pruneWeeklyAnalyticsHistory,
  savedFindingPreference,
  saveFindingPreference,
  saveWeeklyReview,
  storeWeeklyFinding,
} from "~/features/analytics/data/weekly-review-store.server";
import {
  parseWeeklyEvidence,
  readWeeklyEvidence,
} from "~/features/analytics/weekly-evidence.server";
import { readWeeklyCorrection } from "~/features/analytics/weekly-finding.server";
import { recoverWeeklyHistory } from "~/features/analytics/weekly-history.server";
import {
  loadAnalyticsTrends,
  loadBasicAnalytics,
  loadWeeklyReview,
  pruneAnalyticsHistory,
  sweepWeeklyAnalytics,
  updateWeeklyReview,
} from "~/features/analytics/weekly-review.server";
import {
  earlierWeeklyWindows,
  weeklyDates,
  weeklyWindow,
} from "~/features/analytics/weekly-window.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { hasDetailedAnalyticsAccess } from "~/features/payments/subscriptions.server";

vi.mock("~/features/analytics/audience-retention.server", () => ({
  pruneVersionedAudienceHistory: vi.fn(),
}));
vi.mock("~/features/analytics/audience-history.server", () => ({
  captureFollowerObservation: vi.fn(),
}));
vi.mock("~/features/analytics/data/analytics-quality.server", () => ({
  pruneMobileVitals: vi.fn(),
}));
vi.mock("~/features/analytics/engagement-calendar.server", () => ({
  captureEngagementHistory: vi.fn(),
}));
vi.mock("~/features/analytics/weekly-performance.server", () => ({
  collectRecentPerformance: vi.fn().mockResolvedValue(undefined),
  collectWeeklyPerformance: vi.fn().mockResolvedValue(undefined),
  loadPerformanceHistory: vi.fn().mockResolvedValue(null),
  loadWeeklyPerformance: vi.fn().mockResolvedValue(null),
  pruneBasicPerformance: vi.fn(),
}));
vi.mock("~/features/analytics/data/content-catalog.server", () => ({
  listTrackedContentPreviews: vi.fn(),
}));
vi.mock("~/features/analytics/data/follower-activity-archive.server", () => ({
  captureFollowerActivitySnapshot: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("~/features/analytics/data/follower-history.server", () => ({
  pruneFollowerHistory: vi.fn(),
  readFollowerHistory: vi.fn().mockResolvedValue([]),
}));
vi.mock("~/features/analytics/data/queue-performance.server", () => ({
  readQueuePerformance: vi.fn().mockResolvedValue([]),
}));
vi.mock("~/features/analytics/data/content-opportunities.server", () => ({
  loadContentOpportunities: vi.fn().mockResolvedValue([]),
}));
vi.mock(
  import("~/features/analytics/data/weekly-archive.server"),
  async (original) => ({
    ...(await original()),
    listWeeklyArchives: vi.fn(),
    pruneWeeklyArchives: vi.fn(),
  })
);
vi.mock("~/features/analytics/data/weekly-participation.server", () => ({
  readWeeklyParticipation: vi.fn().mockResolvedValue(null),
  saveWeeklyParticipation: vi.fn(),
  pruneWeeklyParticipation: vi.fn(),
}));
vi.mock("~/features/analytics/data/weekly-review-store.server", () => ({
  claimWeeklyAnalytics: vi.fn(),
  findPreviousWeeklyRevision: vi.fn().mockResolvedValue(null),
  findWeeklyReview: vi.fn(),
  finishWeeklyAnalytics: vi.fn(),
  getAnalyticsUser: vi.fn(),
  hideWeeklyFinding: vi.fn(),
  listDueWeeklyAnalytics: vi.fn(),
  listPreviousWeeklyReviews: vi.fn(),
  listWeeklyDismissals: vi.fn().mockResolvedValue([]),
  nextWeeklyCheckAt: vi.fn().mockResolvedValue(null),
  pruneWeeklyAnalyticsHistory: vi.fn(),
  requestWeeklyAnalytics: vi.fn(),
  restoreWeeklyDismissals: vi.fn(),
  saveAnalyticsFocus: vi.fn(),
  savedFindingPreference: vi.fn().mockResolvedValue(false),
  saveFindingPreference: vi.fn(),
  saveWeeklyReview: vi.fn(),
  storeWeeklyFinding: vi.fn().mockResolvedValue({ count: 1 }),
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
vi.mock("~/features/payments/subscriptions.server", () => ({
  hasDetailedAnalyticsAccess: vi.fn(),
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
  vi.mocked(savedFindingPreference).mockResolvedValue(false);
  vi.mocked(nextWeeklyCheckAt).mockResolvedValue(null);
  vi.mocked(getAnalyticsUser).mockResolvedValue({
    npub: pubkey,
    timezone: "UTC",
    analyticsFocus: "highlights",
    analyticsRequestedAt: null,
  });
  vi.mocked(hasDetailedAnalyticsAccess).mockResolvedValue(true);
  vi.mocked(listDueWeeklyAnalytics).mockResolvedValue([{ id: "user" }]);
  vi.mocked(claimWeeklyAnalytics).mockResolvedValue(now);
  vi.mocked(finishWeeklyAnalytics).mockResolvedValue({ count: 1 });
  vi.mocked(saveWeeklyReview).mockResolvedValue(true);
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
          findingDecision: null,
          findingDecidedAt: null,
          evidence: body(current),
        }
      : null
  );
});

describe("retained analytics release paths", () => {
  it("shows a known refresh and the next completed local week on both plans while coverage is pending", async () => {
    const timezone = "Europe/Riga";
    const check = new Date("2026-03-26T14:00:00Z");
    const local = weeklyWindow(timezone, check);
    const scheduled = new Date("2026-03-26T14:30:00Z");
    const pending = { status: "pending", count: null, items: [] };
    const row = await findWeeklyReview("user", current, null, true);
    if (!row) throw new Error("expected weekly evidence fixture");
    const detail = {
      ...row,
      startAt: new Date(local.start * 1000),
      endAt: new Date(local.end * 1000),
      timezone,
      checkedAt: check,
      capturedAt: check,
      evidence: {
        ...body(local),
        conversations: pending,
        support: pending,
        coverage: {
          retained_from: local.start,
          conversations_reason: "coverage_unconfirmed",
          support_reason: "coverage_unconfirmed",
        },
      },
    };
    vi.mocked(findWeeklyReview).mockImplementation(
      async (_id, _window, _review, paid) =>
        paid
          ? detail
          : {
              ...detail,
              isDetailed: false,
              evidence: {
                conversations: "pending",
                support: "pending",
                replyDays: null,
                satsDays: null,
                replies: null,
                receipts: null,
                sats: null,
              },
            }
    );
    vi.mocked(nextWeeklyCheckAt)
      .mockResolvedValueOnce(scheduled)
      .mockResolvedValueOnce(check);
    const paid = await loadWeeklyReview(
      "user",
      { ...account, timezone },
      new URLSearchParams(),
      check
    );
    expect(paid.reviewState).toBe("pending");
    expect(paid.firstReviewTiming).toEqual({
      nextWeekEndsAt: "2026-03-29T21:00:00Z",
      nextCheckAt: scheduled.toISOString(),
    });
    const free = await loadBasicAnalytics(
      "user",
      { ...account, paid: false, timezone },
      check
    );
    expect(free.firstReviewTiming).toEqual({
      nextWeekEndsAt: "2026-03-29T21:00:00Z",
      nextCheckAt: null,
    });
  });

  it("passes the repeat participation summary to Overview without contributor rows", async () => {
    const row = await findWeeklyReview("user", current, null, true);
    if (!row) throw new Error("expected weekly evidence fixture");
    const id = (value: number) => value.toString(16).padStart(64, "0");
    const items = Array.from({ length: 10 }, (_, index) =>
      Array.from({ length: index < 5 ? 2 : 1 }, (_unused, day) => ({
        id: id(100 + index * 2 + day),
        actor: id(200 + index),
        root: id(300 + day),
        parent: id(300 + day),
        at: current.start + day * 86400 + index,
        excerpt: "Public reply",
        parent_excerpt: "Creator post",
      }))
    ).flat();
    vi.mocked(findWeeklyReview).mockImplementation(async (_id, window) =>
      window.start === current.start
        ? {
            ...row,
            evidence: {
              ...body(current),
              conversations: { status: "covered", count: items.length, items },
            },
          }
        : null
    );
    const report = await loadWeeklyReview(
      "user",
      account,
      new URLSearchParams(),
      now
    );
    expect(report.repeatAccounts).toEqual({ active: 10, regular: 5 });
    expect(report.repliers).toBeNull();
  });

  it("keeps whole-thread totals and public goal progress separate from the pinned week", async () => {
    const root = "c".repeat(64);
    const goal = "d".repeat(64);
    const currentRow = await findWeeklyReview("user", current, null, true);
    if (!currentRow) throw new Error("expected weekly evidence fixture");
    const weekly = {
      ...body(current),
      conversations: {
        status: "covered",
        count: 1,
        items: [
          {
            id: "1".repeat(64),
            actor: "2".repeat(64),
            root,
            parent: root,
            at: current.start + 1,
            excerpt: "Reply",
            parent_excerpt: "Thread",
          },
        ],
      },
      support: {
        status: "covered",
        count: 1,
        items: [
          {
            id: "3".repeat(64),
            at: current.end - 1,
            target: "work",
            target_id: goal,
            sats: 4,
          },
        ],
      },
    };
    vi.mocked(findWeeklyReview).mockImplementation(async (_user, window) =>
      window.start === current.start
        ? { ...currentRow, evidence: weekly }
        : null
    );
    vi.mocked(listTrackedContentPreviews).mockResolvedValue([]);
    vi.mocked(nostrmashRequest).mockImplementation(async (path) =>
      path.includes("/threads/")
        ? {
            status: 200,
            body: {
              root_event_id: root,
              reply_count: 7,
              participant_count: 5,
              max_depth: 3,
              last_activity_at: current.end + 1,
            },
          }
        : {
            status: 200,
            body: {
              event_id: goal,
              author: pubkey,
              amount_msats: 55000,
              raised_sats: 27,
            },
          }
    );
    await expect(
      loadWeeklyReview(
        "user",
        account,
        new URLSearchParams({ view: "conversations", thread: root }),
        now
      )
    ).resolves.toMatchObject({
      thread: { events: 1 },
      threadSummary: { reply_count: 7, participant_count: 5 },
    });
    await expect(
      loadWeeklyReview(
        "user",
        account,
        new URLSearchParams({ view: "support", work: goal }),
        now
      )
    ).resolves.toMatchObject({
      sats: 4,
      supportGoal: { raised_sats: 27, amount_msats: 55000 },
    });
  });
  it("saves the decision and replays the historical focus after a preference change", async () => {
    const report = await loadWeeklyReview(
      "user",
      account,
      new URLSearchParams(),
      now
    );
    expect(storeWeeklyFinding).toHaveBeenCalledWith(
      "user",
      "current-review",
      {
        focus: "highlights",
        reason: "none",
        rule: 1,
        revision: "b".repeat(64),
        ranked: [],
        recency: null,
        hasHidden: false,
      },
      now,
      false
    );
    expect(report.reviewState).toBe("quiet");

    const [old] = earlierWeeklyWindows(current, 1);
    if (!old) throw new Error("expected an earlier week");
    const evidence = {
      ...body(old),
      support: {
        status: "covered",
        count: 1,
        items: [
          {
            id: "c".repeat(64),
            at: old.start,
            sats: 123,
            target: "profile",
            target_id: "",
          },
        ],
      },
    };
    vi.mocked(findWeeklyReview).mockResolvedValueOnce({
      id: "saved",
      userId: "user",
      isDetailed: true,
      timezone: old.timezone,
      startAt: new Date(old.start * 1000),
      endAt: new Date(old.end * 1000),
      revision: evidence.revision,
      checkedAt: now,
      capturedAt: now,
      findingDecision: {
        focus: "support",
        reason: "focus",
        rule: 1,
        revision: evidence.revision,
        ranked: ["support"],
        recency: "support",
        hasHidden: false,
      },
      findingDecidedAt: now,
      evidence,
    });
    const historical = await loadWeeklyReview(
      "user",
      { ...account, focus: "conversations" },
      new URLSearchParams("review=saved"),
      now
    );
    expect(historical.focus).toBe("support");
    expect(historical.lead?.sats).toBe(123);
    expect(historical.findingReason).toBe("focus");
    expect(storeWeeklyFinding).toHaveBeenCalledTimes(1);
  });

  it("links a quiet week to the latest earlier saved standout", async () => {
    const [prior] = earlierWeeklyWindows(current, 1);
    if (!prior) throw new Error("expected an earlier week");
    const revision = "d".repeat(64);
    vi.mocked(listPreviousWeeklyReviews).mockResolvedValue([
      {
        id: "earlier-standout",
        timezone: prior.timezone,
        endAt: new Date(prior.end * 1000),
        revision,
        findingDecision: {
          revision,
          rule: 1,
          focus: "support",
          reason: "focus",
          ranked: ["support"],
          recency: "support",
          hasHidden: false,
        },
      },
    ]);
    await expect(
      loadWeeklyReview("user", account, new URLSearchParams(), now)
    ).resolves.toMatchObject({
      reviewState: "quiet",
      lastFinding: {
        id: "earlier-standout",
        family: "support",
        label: prior.label,
      },
    });
  });

  it("records the selected preference only for the current paid review and choice order", async () => {
    const root = "c".repeat(64);
    const row = await findWeeklyReview("user", current, null, true);
    if (!row) throw new Error("expected weekly evidence fixture");
    vi.mocked(findWeeklyReview).mockResolvedValue({
      ...row,
      evidence: {
        ...body(current),
        conversations: {
          status: "covered",
          count: 1,
          items: [
            {
              id: "1".repeat(64),
              actor: "2".repeat(64),
              root,
              parent: root,
              at: current.start + 1,
              excerpt: "Reply",
              parent_excerpt: "Thread",
            },
          ],
        },
        support: {
          status: "covered",
          count: 2,
          items: ["3", "4"].map((id, index) => ({
            id: id.repeat(64),
            at: current.end - 2 + index,
            target: "profile",
            target_id: "",
            sats: 4,
          })),
        },
      },
    });
    const replyFocus = { ...account, focus: "conversations" as const };
    const page = await loadWeeklyReview(
      "user",
      replyFocus,
      new URLSearchParams(),
      now
    );
    const [first, second] = page.comparison?.choices ?? [];
    if (!first || !second)
      throw new Error("expected different goal and recency candidates");
    expect(page.lead?.id).toBe(root);
    expect(page.recency).toBe("support");
    const vote = new FormData();
    vote.set("intent", "finding-preference");
    vote.set("review", "current-review");
    vote.set("focus", replyFocus.focus);
    vote.set("first", first.id);
    vote.set("second", second.id);
    vote.set("choice", "support");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    try {
      expect(
        await updateWeeklyReview("user", { ...replyFocus, paid: false }, vote)
      ).toBe(false);
      vote.set("first", second.id);
      expect(await updateWeeklyReview("user", replyFocus, vote)).toBe(false);
      vote.set("first", first.id);
      vote.set("review", "previous-review");
      expect(await updateWeeklyReview("user", replyFocus, vote)).toBe(false);
      expect(saveFindingPreference).not.toHaveBeenCalled();
      vote.set("review", "current-review");
      vi.mocked(saveFindingPreference).mockResolvedValueOnce(true);
      expect(await updateWeeklyReview("user", replyFocus, vote)).toBe(true);
      expect(saveFindingPreference).toHaveBeenCalledExactlyOnceWith({
        userId: "user",
        window: current,
        reviewId: "current-review",
        decision: { revision: row.revision, focus: replyFocus.focus, rule: 1 },
        shownFirst: first.id === root ? "goal" : "recency",
        preferred: "recency",
      });
      vi.mocked(savedFindingPreference).mockResolvedValueOnce(true);
      expect(await updateWeeklyReview("user", replyFocus, vote)).toBe(true);
      expect(saveFindingPreference).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("expires mobile buckets alongside the weekly Analytics retention job", async () => {
    await pruneAnalyticsHistory(now);
    expect(pruneMobileVitals).toHaveBeenCalledExactlyOnceWith(now);
    expect(pruneVersionedAudienceHistory).toHaveBeenCalledExactlyOnceWith(now);
    expect(pruneWeeklyAnalyticsHistory).toHaveBeenCalledOnce();
  });

  it("dates changes to comparable totals and suppresses a weaker indexed result", async () => {
    const prior = {
      ...body(current),
      revision: "c".repeat(64),
      support: {
        status: "covered",
        count: 1,
        items: [
          {
            id: "d".repeat(64),
            at: current.start,
            sats: 25,
            target: "profile",
            target_id: "",
          },
        ],
      },
    };
    const currentEvidence = parseWeeklyEvidence(body(current), pubkey, current);
    if (!currentEvidence) throw new Error("expected valid evidence");
    vi.mocked(findPreviousWeeklyRevision).mockResolvedValueOnce({
      evidence: prior,
    });
    await expect(
      readWeeklyCorrection("user", current, currentEvidence, now)
    ).resolves.toEqual({
      checkedAt: now.toISOString(),
      changes: [
        { metric: "receipts", previous: 1, current: 0 },
        { metric: "sats", previous: 25, current: 0 },
      ],
    });
    vi.mocked(findPreviousWeeklyRevision).mockResolvedValueOnce({
      evidence: prior,
    });
    await expect(
      readWeeklyCorrection(
        "user",
        current,
        {
          ...currentEvidence,
          support: { status: "pending", count: null, items: [] },
        },
        now
      )
    ).resolves.toBeNull();
  });

  it("opens archived totals for the exact selected week without requesting live evidence", async () => {
    const [old] = earlierWeeklyWindows(current, 8).slice(-1);
    if (!old) throw new Error("expected historical week");
    vi.mocked(listWeeklyArchives).mockResolvedValue([
      {
        start: old.start,
        end: old.end,
        checkedAt: now.toISOString(),
        provenance: null,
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

  it("backs off a self-hosted sweep during rate limiting and resumes detailed collection", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "self_hosted");
    try {
      vi.mocked(readWeeklyEvidence)
        .mockResolvedValueOnce({ status: 429, evidence: null })
        .mockResolvedValueOnce({
          status: 200,
          evidence: parseWeeklyEvidence(body(current), pubkey, current),
        });
      await sweepWeeklyAnalytics(now);
      expect(captureFollowerActivitySnapshot).not.toHaveBeenCalled();
      expect(saveWeeklyReview).not.toHaveBeenCalled();

      await sweepWeeklyAnalytics(now);
      expect(captureFollowerActivitySnapshot).toHaveBeenCalledOnce();
      expect(saveWeeklyReview).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("recovers history from a paid background refresh and skips a missing floor", async () => {
    const retained = parseWeeklyEvidence(body(current), pubkey, current);
    if (!retained?.provenance) throw new Error("expected retained evidence");
    vi.mocked(readWeeklyEvidence).mockResolvedValueOnce({
      status: 200,
      evidence: retained,
    });
    await sweepWeeklyAnalytics(now);
    expect(captureFollowerActivitySnapshot).toHaveBeenCalledWith(
      "user",
      pubkey,
      expect.objectContaining({ start: current.start }),
      expect.any(Date)
    );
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
      {
        start: old.start,
        end: old.end,
        checkedAt: now.toISOString(),
        provenance: null,
        totals,
      },
      {
        start: current.start,
        end: current.end,
        checkedAt: now.toISOString(),
        provenance: null,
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
    const precedingStart = earlierWeeklyWindows(current, 23).at(-1)?.start;
    expect(listWeeklyArchives).toHaveBeenCalledWith(
      "user",
      pubkey,
      precedingStart,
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

  it("compares two exact, equal-length periods only with matching covered observations", async () => {
    const windows = [current, ...earlierWeeklyWindows(current, 3)];
    const archives = windows.map((window, index) => {
      const evidence = parseWeeklyEvidence(body(window), pubkey, window);
      return {
        start: window.start,
        end: window.end,
        checkedAt: now.toISOString(),
        provenance: evidence?.provenance ?? null,
        totals: {
          conversations: "covered" as const,
          support: "covered" as const,
          replies: index * 2,
          receipts: 1,
          sats: 10,
        },
      };
    });
    const read = () =>
      loadAnalyticsTrends("user", account, new URLSearchParams("weeks=2"), now);

    vi.mocked(listWeeklyArchives).mockResolvedValue(archives);
    const covered = await read();
    expect(covered.metrics.replies).toEqual({
      selected: { total: 2, measuredWeeks: 2, coveredWeeks: 2 },
      previous: { total: 10, measuredWeeks: 2, coveredWeeks: 2 },
      change: -8,
    });
    expect(covered.metrics.sats.change).toBe(-10);
    expect(covered.rangeLabel).not.toBe(covered.precedingLabel);

    vi.mocked(listWeeklyArchives).mockResolvedValue(
      archives.map((row, index) =>
        index === 3 ? { ...row, provenance: null } : row
      )
    );
    expect((await read()).metrics.replies).toMatchObject({
      previous: { total: 10, coveredWeeks: 2 },
      change: null,
    });

    vi.mocked(listWeeklyArchives).mockResolvedValue(
      archives.slice(0, 3).map((row, index) =>
        index === 1
          ? {
              ...row,
              totals: { ...row.totals, conversations: "observed" as const },
            }
          : row
      )
    );
    expect((await read()).metrics.replies).toEqual({
      selected: { total: 2, measuredWeeks: 2, coveredWeeks: 1 },
      previous: { total: 4, measuredWeeks: 1, coveredWeeks: 1 },
      change: null,
    });
  });

  it("shows a year of archived local weeks, skipping incompatible bounds and retained detail reads", async () => {
    const zone = "Europe/Riga";
    const [anchor] = earlierWeeklyWindows(weeklyWindow(zone, now), 1);
    if (!anchor) throw new Error("expected historical anchor");
    const windows = [anchor, ...earlierWeeklyWindows(anchor, 103)];
    const old = windows[51];
    const prior = windows[103];
    if (!old || !prior) throw new Error("expected two year-long periods");
    const totals = {
      conversations: "observed" as const,
      support: "pending" as const,
      replies: 5,
      receipts: null,
      sats: null,
    };
    const archive = {
      start: old.start,
      end: old.end,
      checkedAt: now.toISOString(),
      provenance: null,
      totals,
    };
    vi.mocked(listWeeklyArchives).mockResolvedValue([
      archive,
      {
        ...archive,
        end: old.end - 3600,
        totals: { ...totals, replies: 999 },
      },
    ]);

    const result = await loadAnalyticsTrends(
      "user",
      { ...account, timezone: zone },
      new URLSearchParams({ weeks: "52", period: weeklyDates(anchor).from }),
      now
    );
    expect(result.weeks).toHaveLength(52);
    expect(result.weeks[0]).toMatchObject({
      period: weeklyDates(old).from,
      totals,
    });
    expect(result.weeks.at(-1)?.period).toBe(weeklyDates(anchor).from);
    expect(result.metrics.replies.selected).toEqual({
      total: 5,
      measuredWeeks: 1,
      coveredWeeks: 0,
    });
    expect(result.metrics.sats.selected.total).toBeNull();
    expect(result.metrics.replies.change).toBeNull();
    expect(result.comparisonLength).toBe(4);
    expect(listWeeklyArchives).toHaveBeenCalledWith(
      "user",
      pubkey,
      prior.start,
      anchor.end
    );
    expect(readWeeklyEvidence).not.toHaveBeenCalled();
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
