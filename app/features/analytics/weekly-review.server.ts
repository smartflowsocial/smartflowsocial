import { createHash } from "node:crypto";

import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import { hasDetailedAnalyticsAccess } from "~/features/payments/subscriptions.server";
import { logInfo, logWarning } from "~/lib/error-logger.server";
import { convertToHex } from "~/lib/nostr-conversion";

import { captureFollowerObservation } from "./audience-history.server";
import { pruneVersionedAudienceHistory } from "./audience-retention.server";
import {
  recordWeeklyFindingInteraction,
  recordWeeklyRefresh,
} from "./collection-metrics.server";
import { readContentMilestones } from "./content-insights.server";
import { buildContentPreview } from "./content-preview";
import { pruneMobileVitals } from "./data/analytics-quality.server";
import { listTrackedContentPreviews } from "./data/content-catalog.server";
import { saveContentCheckpoints } from "./data/content-checkpoints.server";
import { loadContentOpportunities } from "./data/content-opportunities.server";
import { captureFollowerActivitySnapshot } from "./data/follower-activity-archive.server";
import { readFollowerHistory } from "./data/follower-history.server";
import { savePublishingWeek } from "./data/publishing-history.server";
import { readQueuePerformance } from "./data/queue-performance.server";
import { listWeeklyArchives } from "./data/weekly-archive.server";
import {
  findWeeklyReview,
  getAnalyticsUser,
  hideWeeklyFinding,
  claimWeeklyAnalytics,
  finishWeeklyAnalytics,
  listDueWeeklyAnalytics,
  listPreviousWeeklyReviews,
  nextWeeklyCheckAt,
  requestWeeklyAnalytics,
  listWeeklyDismissals,
  pruneWeeklyAnalyticsHistory,
  restoreWeeklyDismissals,
  saveAnalyticsFocus,
  savedFindingPreference,
  saveFindingPreference,
  saveWeeklyReview,
} from "./data/weekly-review-store.server";
import { captureEngagementHistory } from "./engagement-calendar.server";
import { followerComparisonHeld } from "./follower-comparison.server";
import {
  readAnalyticsThread,
  readAnalyticsZapGoal,
} from "./nostr-detail.server";
import { topRepliers } from "./top-repliers";
import {
  keepsWeeklyCoverage,
  readWeeklyProvenance,
  sameWeeklyRelayScope,
  weeklyCoverageStatus,
} from "./weekly-coverage";
import {
  parseWeeklyEvidence,
  readWeeklyEvidence,
} from "./weekly-evidence.server";
import {
  previousWeeklyFinding,
  weeklyFindingComparison,
  type FindingApproach,
} from "./weekly-finding";
import {
  readWeeklyCorrection,
  resolveWeeklyFinding,
} from "./weekly-finding.server";
import {
  recoverWeeklyHistory,
  weeklyHistoryFloor,
} from "./weekly-history.server";
import { parseParticipationLookback } from "./weekly-participation";
import {
  captureWeeklyParticipation,
  loadWeeklyParticipation,
  readParticipationLookback,
} from "./weekly-participation.server";
import {
  collectRecentPerformance,
  collectWeeklyPerformance,
  loadPerformanceHistory,
  loadWeeklyPerformance,
  pruneBasicPerformance,
} from "./weekly-performance.server";
import {
  isFocus,
  rankPublicSupporters,
  supportByWork,
  supportParticipants,
  weeklyActivities,
  weeklyAudience,
  weeklyTotals,
  type Activity,
  type Family,
  type Focus,
  type Receipt,
  type ReviewWindow,
  type SupportRank,
} from "./weekly-review";
import { compareWeeklyTrend, trendLengths } from "./weekly-trends";
import {
  earlierWeeklyWindows,
  nextWeeklyReviewBoundary,
  selectedAnalyticsWeek,
  weeklyDates,
  weeklyWindow,
} from "./weekly-window.server";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const instant = z.int().nonnegative();
const REFRESH_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RETENTION_MS = 45 * REFRESH_MAX_AGE_MS;
const PAGE_SIZE = 25;

interface AnalyticsAccount {
  pubkey: string;
  paid: boolean;
  timezone: string | null;
  focus: Focus;
  requestedAt?: Date | null;
}

export async function getAnalyticsAccount(
  userId: string
): Promise<AnalyticsAccount | null> {
  const [user, paid] = await Promise.all([
    getAnalyticsUser(userId),
    hasDetailedAnalyticsAccess(userId),
  ]);
  const pubkey = convertToHex(user?.npub);
  if (!user || !pubkey || !hex.safeParse(pubkey).success) return null;
  return {
    pubkey,
    paid,
    timezone: user.timezone,
    requestedAt: user.analyticsRequestedAt,
    focus: isFocus(user.analyticsFocus)
      ? user.analyticsFocus
      : ("highlights" as const),
  };
}

function reviewKey(window: ReviewWindow, paid: boolean) {
  return `${window.start}:${window.end}:${paid ? "detailed" : "basic"}`;
}

export function scheduleWeeklyAnalytics(
  userId: string,
  account: AnalyticsAccount,
  now: Date,
  window = weeklyWindow(account.timezone, now)
) {
  return requestWeeklyAnalytics(userId, reviewKey(window, account.paid), now);
}

async function captureDetailedHistory(
  userId: string,
  account: AnalyticsAccount,
  window: ReviewWindow,
  checkedAt: Date
) {
  const { pubkey } = account;
  const results = await Promise.allSettled([
    captureFollowerObservation(userId, pubkey),
    captureFollowerActivitySnapshot(userId, pubkey, window, checkedAt),
    captureEngagementHistory(userId, pubkey, window.timezone, checkedAt),
    savePublishingWeek(userId, pubkey, window, checkedAt),
    Promise.all([
      readContentMilestones(pubkey, "", 1, 4800),
      readContentMilestones(pubkey, "", 30023, 4800),
    ]).then((groups) => saveContentCheckpoints(userId, pubkey, groups.flat())),
    ...["", "?kind=30023"].map((kind) =>
      nostrmashRequest(`/api/v1/authors/${pubkey}/analytics/post-age${kind}`, {
        timeoutMs: 4800,
      })
    ),
  ]);
  if (results.some((result) => result.status === "rejected")) {
    logWarning("Detailed Analytics history check failed", { userId });
  }
}

async function refreshWeeklyReview(
  userId: string,
  account: AnalyticsAccount,
  window: ReviewWindow,
  background: boolean
) {
  const now = new Date();
  const key = reviewKey(window, account.paid);
  const lease = await claimWeeklyAnalytics(userId, key, now, background);
  if (!lease) return;
  const refreshStarted = performance.now();
  let saved: ReturnType<typeof parseWeeklyEvidence> = null;
  let savedAt: number | null = null;
  let delayMinutes = 15;
  const selfHosted = currentDeployment().mode === "self-hosted";
  let detailedHistory =
    account.paid && background && !selfHosted
      ? captureDetailedHistory(userId, account, window, now)
      : null;
  const performanceCapture = (
    background
      ? collectRecentPerformance(userId, account, window)
      : collectWeeklyPerformance(userId, account, window, 1800)
  ).catch(() => logWarning("Weekly performance check failed", { userId }));
  try {
    const { evidence: data, status } = await readWeeklyEvidence(
      account.pubkey,
      window,
      background ? 6500 : 1800
    );
    if (!data) {
      delayMinutes = selfHosted ? 15 : 2;
      logWarning("Weekly analytics evidence unavailable", {
        userId,
        status,
      });
      return;
    }
    if (selfHosted && account.paid && background) {
      detailedHistory = captureDetailedHistory(userId, account, window, now);
    }
    const recorded = await saveWeeklyReview(
      userId,
      window,
      data,
      now,
      account.paid
        ? undefined
        : { ...weeklyTotals(data, window), provenance: data.provenance }
    );
    if (recorded === false) return;
    saved = data;
    savedAt = performance.now();
    if (data.conversations.count !== null && data.support.count !== null) {
      delayMinutes = account.paid ? 60 : 360;
    }
    if (account.paid && background) {
      const sourceFloor = data.provenance?.coverage.retained_from;
      if (sourceFloor !== undefined) {
        await Promise.allSettled([
          recoverWeeklyHistory(
            userId,
            account.pubkey,
            window,
            now,
            sourceFloor
          ),
        ]);
      }
      await captureWeeklyParticipation(
        userId,
        window,
        data,
        now,
        new Date(+now - RETENTION_MS)
      );
    }
  } catch (error) {
    logWarning("Weekly analytics refresh failed", {
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    await Promise.all([detailedHistory, performanceCapture]);
    recordWeeklyRefresh(
      account.paid,
      saved,
      ((savedAt ?? performance.now()) - refreshStarted) / 1000
    );
    await finishWeeklyAnalytics(
      userId,
      key,
      lease,
      new Date(
        now.getTime() +
          (background &&
          account.paid &&
          account.requestedAt &&
          +account.requestedAt < +now - 30 * REFRESH_MAX_AGE_MS
            ? Math.max(delayMinutes, 12 * 60)
            : delayMinutes) *
            60_000
      )
    );
  }
}

export async function sweepWeeklyAnalytics(now = new Date()) {
  const users = await listDueWeeklyAnalytics(now);
  // Limit pressure on NostrMash even when many accounts become due together.
  for (let offset = 0; offset < users.length; offset += 4) {
    await Promise.all(
      users.slice(offset, offset + 4).map(async ({ id }) => {
        try {
          const account = await getAnalyticsAccount(id);
          if (!account) return;
          await refreshWeeklyReview(
            id,
            account,
            weeklyWindow(account.timezone, now),
            true
          );
        } catch (error) {
          logWarning("Weekly analytics account refresh failed", {
            userId: id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })
    );
  }
}

export async function pruneAnalyticsHistory(now = new Date()) {
  await Promise.all([
    pruneWeeklyAnalyticsHistory(
      new Date(now.getTime() - RETENTION_MS),
      new Date(now.getTime() - RETENTION_MS - 8 * REFRESH_MAX_AGE_MS)
    ),
    pruneMobileVitals(now),
    pruneVersionedAudienceHistory(now),
    pruneBasicPerformance(new Date(+now - RETENTION_MS)),
  ]);
}

async function findCurrentWeeklyReview(
  userId: string,
  account: AnalyticsAccount,
  window: ReviewWindow,
  now: Date
) {
  await scheduleWeeklyAnalytics(userId, account, now, window);
  const stored = await findWeeklyReview(userId, window, null, account.paid);
  if (stored) return stored;
  await refreshWeeklyReview(userId, account, window, false);
  return findWeeklyReview(userId, window, null, account.paid);
}

const days = z.array(instant).length(7).nullable();
const basicSchema = z.object({
  conversations: weeklyCoverageStatus,
  support: weeklyCoverageStatus,
  replyDays: days,
  satsDays: days,
  replies: instant.nullable(),
  receipts: instant.nullable(),
  sats: instant.nullable(),
});

async function loadFirstReviewTiming(
  userId: string,
  window: ReviewWindow,
  now: Date
) {
  const scheduled = await nextWeeklyCheckAt(userId);
  return {
    nextWeekEndsAt: nextWeeklyReviewBoundary(window),
    nextCheckAt: scheduled && scheduled > now ? scheduled.toISOString() : null,
  };
}

export async function loadBasicAnalytics(
  userId: string,
  account: AnalyticsAccount,
  now = new Date()
) {
  const window = weeklyWindow(account.timezone, now);
  const stored = await findCurrentWeeklyReview(userId, account, window, now);
  const performance = await loadWeeklyPerformance(userId, account, window);
  const basic = basicSchema.safeParse(stored?.evidence);
  // A recent paid snapshot can supply the free aggregates after a downgrade.
  const previous = basic.success
    ? null
    : await findWeeklyReview(userId, window, null, true);
  const previousEvidence = parseWeeklyEvidence(
    previous?.evidence,
    account.pubkey,
    window
  );
  const totals = basic.success
    ? basic.data
    : previousEvidence
      ? weeklyTotals(previousEvidence, window)
      : null;
  const checkedAt = stored?.checkedAt ?? previous?.checkedAt ?? null;
  return {
    window,
    totals,
    performance,
    firstReviewTiming:
      !totals ||
      (totals.conversations === "pending" && totals.support === "pending")
        ? await loadFirstReviewTiming(userId, window, now)
        : null,
    provenance: totals
      ? readWeeklyProvenance(
          basic.success ? stored?.evidence : previous?.evidence,
          totals.conversations,
          totals.support
        )
      : null,
    checkedAt: checkedAt?.toISOString() ?? null,
    pubkey: account.pubkey,
  };
}

export type BasicAnalyticsView = Awaited<ReturnType<typeof loadBasicAnalytics>>;

function reviewAudience(
  data: ReturnType<typeof parseWeeklyEvidence>,
  previous: Array<ReturnType<typeof parseWeeklyEvidence>>
) {
  if (data?.conversations.count == null) return null;
  const comparable =
    data.conversations.status === "covered" &&
    previous.length > 0 &&
    previous.every(
      (week) =>
        week?.conversations.status === "covered" &&
        sameWeeklyRelayScope(data.provenance, week.provenance)
    );
  const previousReplies = comparable
    ? previous.flatMap((week) => week?.conversations.items ?? [])
    : null;
  return weeklyAudience(data.conversations.items, previousReplies);
}

function reviewSupportParticipants(
  current: NonNullable<ReturnType<typeof parseWeeklyEvidence>>,
  previous: Array<ReturnType<typeof parseWeeklyEvidence>>
) {
  const comparable =
    current.support.status === "covered" &&
    current.support_public_attribution &&
    previous.length > 0 &&
    previous.every(
      (week) =>
        week?.support_public_attribution &&
        week.support.status === "covered" &&
        sameWeeklyRelayScope(current.provenance, week.provenance)
    );
  const priorReceipts = comparable
    ? previous.flatMap((week) => week?.support.items ?? [])
    : null;
  return {
    profile: {
      ...supportParticipants(current.support.items, priorReceipts),
      attributionAvailable: current.support_public_attribution === true,
    },
    priorReceipts,
  };
}

async function loadSupportedWorks(
  userId: string,
  search: URLSearchParams,
  receipts: Receipt[],
  attributionAvailable: boolean,
  priorReceipts: Receipt[] | null
) {
  const works = supportByWork(receipts, attributionAvailable, priorReceipts);
  const canRankReturning = works.some((work) => work.returning !== null);
  const sortBy = search.get("rank");
  const sort: SupportRank =
    sortBy === "receipts" ||
    (sortBy === "supporters" && attributionAvailable) ||
    (sortBy === "returning" && canRankReturning)
      ? sortBy
      : "sats";
  const selected = works.find((work) => work.id === search.get("work")) ?? null;
  const ranked = works
    .sort(
      (a, b) => (b[sort] ?? -1) - (a[sort] ?? -1) || a.id.localeCompare(b.id)
    )
    .slice(0, 10);
  const ids = [
    ...new Set(
      [...ranked, ...(selected ? [selected] : [])].map((work) => work.id)
    ),
  ];
  const previews = ids.length
    ? await listTrackedContentPreviews(userId, ids)
    : [];
  const titles = new Map(
    previews.map(({ nostrEventId, kind, contentExcerpt }) => {
      const preview = buildContentPreview(kind, contentExcerpt);
      return [nostrEventId, preview.caption || preview.label] as const;
    })
  );
  const preview = (work: (typeof works)[number]) => ({
    ...work,
    title: titles.get(work.id) ?? `Work · ${work.id.slice(0, 8)}`,
    tracked: titles.has(work.id),
  });
  return {
    items: ranked.map((work) => preview(work)),
    total: works.length,
    sort,
    attributionAvailable,
    lookbackAvailable: priorReceipts !== null,
    canRankReturning,
    selected: selected ? preview(selected) : null,
  };
}

async function loadWeeklySupport(
  userId: string,
  search: URLSearchParams,
  data: ReturnType<typeof parseWeeklyEvidence>,
  previous: Array<ReturnType<typeof parseWeeklyEvidence>>,
  offset: number
) {
  if (data?.support.count == null) return null;
  const { profile, priorReceipts } = reviewSupportParticipants(data, previous);
  const receipts = data.support.items;
  const works = await loadSupportedWorks(
    userId,
    search,
    receipts,
    profile.attributionAvailable,
    priorReceipts
  );
  const selected = works.selected;
  const evidence = selected
    ? receipts.filter(
        (item) => item.target === "work" && item.target_id === selected.id
      )
    : receipts;
  return {
    profile,
    works,
    receipts: evidence
      .slice(offset, offset + PAGE_SIZE)
      .map(({ id, at, sats, target, target_id }) => ({
        id,
        at,
        sats,
        target,
        target_id,
      })),
    length: evidence.length,
    publicSupporters:
      !selected &&
      profile.attributionAvailable &&
      data.support.count === receipts.length
        ? rankPublicSupporters(receipts, data.pubkey)
        : [],
  };
}

async function readWeeklyReviewScope(
  userId: string,
  account: AnalyticsAccount,
  search: URLSearchParams,
  now: Date
) {
  const currentWindow = weeklyWindow(account.timezone, now);
  const selected = selectedAnalyticsWeek(
    account.timezone,
    search.get("period"),
    now
  );
  let window = selected?.window ?? currentWindow;
  const review = search.get("review");
  const snapshot = review
    ? await findWeeklyReview(userId, window, review, true)
    : window.start === currentWindow.start
      ? await findCurrentWeeklyReview(userId, account, window, now)
      : window.end * 1000 >= +now - RETENTION_MS
        ? await findWeeklyReview(userId, window, null, true)
        : null;
  if (snapshot && review) {
    window = weeklyWindow(snapshot.timezone, snapshot.endAt);
  }
  const data = parseWeeklyEvidence(snapshot?.evidence, account.pubkey, window);
  if (
    review &&
    (!data || !snapshot || snapshot.endAt.getTime() < +now - RETENTION_MS)
  ) {
    throw new Response("Weekly review unavailable", { status: 404 });
  }
  return { currentWindow, window, snapshot, data };
}

export async function loadWeeklyReview(
  userId: string,
  account: AnalyticsAccount,
  search: URLSearchParams,
  now = new Date()
) {
  if (!account.paid)
    throw new Response("Paid Analytics required", { status: 403 });
  const { currentWindow, window, snapshot, data } = await readWeeklyReviewScope(
    userId,
    account,
    search,
    now
  );
  const section = search.get("view");
  const detail: Family | "audience" | null =
    section === "support" ||
    section === "conversations" ||
    section === "audience"
      ? section
      : null;
  const page = Math.max(
    1,
    Math.min(40, Number.parseInt(search.get("page") ?? "", 10) || 1)
  );
  const isHistorical = window.start < currentWindow.start;
  const [performance, queuePerformance, opportunities] =
    detail === null && !search.has("review")
      ? await Promise.all([
          loadWeeklyPerformance(userId, account, window),
          readQueuePerformance(
            userId,
            account.pubkey,
            new Date(window.start * 1000),
            new Date(window.end * 1000),
            now,
            window.timezone
          ),
          isHistorical
            ? []
            : loadContentOpportunities(
                userId,
                account.pubkey,
                now,
                window.timezone
              ),
        ])
      : [null, [], []];
  const repliers =
    data && (detail === "audience" || detail === null)
      ? topRepliers(data, window)
      : null;
  const lookback = parseParticipationLookback(search.get("lookback"));
  const [hidden, past, archives, previous] = await Promise.all([
    data ? listWeeklyDismissals(userId, window.start) : [],
    detail ? [] : listPreviousWeeklyReviews(userId, currentWindow.start),
    isHistorical && !data
      ? listWeeklyArchives(userId, account.pubkey, window.start, window.end)
      : [],
    data && (detail === "audience" || detail === "support")
      ? readParticipationLookback(
          userId,
          account.pubkey,
          window,
          lookback,
          new Date(+now - RETENTION_MS)
        )
      : [],
  ]);
  const archive = archives.find(
    (row) => row.start === window.start && row.end === window.end
  );
  const stale =
    snapshot && !isHistorical
      ? now.getTime() - snapshot.checkedAt.getTime() > REFRESH_MAX_AGE_MS
      : false;
  const dismissed = hidden.map((row) => row.candidate);
  const activities = data ? weeklyActivities(data, window) : [];
  const allReplies = data?.conversations.items ?? [];
  const [followers, finding, correction, participation] = await Promise.all([
    detail === "audience"
      ? readFollowerHistory(
          userId,
          isHistorical ? new Date(window.end * 1000) : now
        )
      : [],
    resolveWeeklyFinding({
      userId,
      snapshot,
      data,
      activities,
      focus: account.focus,
      dismissed,
      now,
      historical: isHistorical,
      stale,
      overview: detail === null,
    }),
    detail === null && snapshot && data
      ? readWeeklyCorrection(userId, window, data, snapshot.capturedAt)
      : null,
    detail === "audience"
      ? loadWeeklyParticipation({
          userId,
          pubkey: account.pubkey,
          window,
          lookback,
          data,
          previous,
          now,
          pinned: search.has("review"),
        })
      : null,
  ]);
  const { lead, decision } = finding;
  const comparison =
    detail || isHistorical || search.has("review")
      ? null
      : weeklyFindingComparison(
          decision,
          activities,
          firstFindingApproach(userId, window.start)
        );
  const reviewState = lead
    ? "finding"
    : data?.conversations.status === "covered" &&
        data.support.status === "covered" &&
        !stale
      ? "quiet"
      : "pending";
  const lastFinding =
    reviewState === "quiet" && !decision.hasHidden && !detail && !isHistorical
      ? previousWeeklyFinding(
          past.filter((row) => row.endAt.getTime() >= +now - RETENTION_MS)
        )
      : null;
  const firstReviewTiming =
    reviewState === "pending" &&
    !archive &&
    !detail &&
    !isHistorical &&
    (!data ||
      (data.conversations.status === "pending" &&
        data.support.status === "pending"))
      ? await loadFirstReviewTiming(userId, window, now)
      : null;
  const root = search.get("thread");
  const filteredReplies = root
    ? allReplies.filter((item) => item.root === root)
    : allReplies;
  const receipts = data?.support.items ?? [];
  const receiptTotals = { profile: 0, work: 0, unknown: 0 };
  for (const item of receipts) receiptTotals[item.target] += item.sats;
  const offset = (page - 1) * PAGE_SIZE;
  const support =
    detail === "support"
      ? await loadWeeklySupport(userId, search, data, previous, offset)
      : null;
  const thread = root
    ? (activities.find(
        (item) => item.family === "conversations" && item.id === root
      ) ?? null)
    : null;
  const goalId = support?.works.selected?.id;
  const [threadSummary, supportGoal] = await Promise.all([
    detail === "conversations" && thread
      ? readAnalyticsThread(thread.id)
      : null,
    goalId ? readAnalyticsZapGoal(goalId, account.pubkey) : null,
  ]);
  return {
    window,
    dates: weeklyDates(window),
    performance,
    queuePerformance,
    opportunities,
    overviewTotals: detail === null && data ? weeklyTotals(data, window) : null,
    repeatAccounts:
      repliers?.regular == null
        ? null
        : { active: repliers.count, regular: repliers.regular },
    repliers: detail === "audience" ? repliers : null,
    archivedAt: archive?.checkedAt ?? null,
    isHistorical,
    history: past.map((row) => ({
      id: row.id,
      label: weeklyWindow(row.timezone, row.endAt).label,
    })),
    lastFinding: lastFinding
      ? {
          id: lastFinding.id,
          family: lastFinding.family,
          label: weeklyWindow(lastFinding.timezone, lastFinding.endAt).label,
        }
      : null,
    firstReviewTiming,
    detail,
    lookback,
    participation,
    audience: reviewAudience(data, detail === "audience" ? previous : []),
    followerComparisonHeld: followerComparisonHeld(followers),
    followers: followers.map((row) => ({
      count: row.count,
      checkedAt: row.checkedAt.toISOString(),
    })),
    totals: detail && data ? weeklyTotals(data, window) : null,
    page,
    thread,
    threadSummary,
    focus: decision.focus,
    pubkey: account.pubkey,
    snapshot: data ? (snapshot?.id ?? null) : null,
    checkedAt:
      archive?.checkedAt ??
      (data ? snapshot?.checkedAt.toISOString() : null) ??
      null,
    provenance: data?.provenance ?? null,
    capturedAt: snapshot?.capturedAt.toISOString() ?? null,
    stale,
    reviewState,
    lead: lead ?? null,
    comparison: comparison
      ? {
          choices: comparison,
          answered: await savedFindingPreference(userId, window.start),
        }
      : null,
    findingRevision: decision.revision,
    recency: decision.recency,
    runnersUp: decision.ranked.slice(1),
    hasHidden: decision.hasHidden,
    findingReason: decision.reason,
    findingRule: decision.rule,
    correction,
    conversations:
      data?.conversations.status ?? archive?.totals.conversations ?? "pending",
    support: data?.support.status ?? archive?.totals.support ?? "pending",
    replyCount: data?.conversations.count ?? archive?.totals.replies ?? null,
    threadCount:
      data?.conversations.count != null
        ? activities.filter((item) => item.family === "conversations").length
        : null,
    receiptCount: data?.support.count ?? archive?.totals.receipts ?? null,
    sats:
      data?.support.count != null
        ? receiptTotals.profile + receiptTotals.work + receiptTotals.unknown
        : (archive?.totals.sats ?? null),
    receiptTotals,
    supportProfile: support?.profile ?? null,
    publicSupporters: support?.publicSupporters ?? [],
    supportGoal,
    supportedWorks: support?.works ?? null,
    replies:
      detail === "conversations"
        ? filteredReplies.slice(offset, offset + PAGE_SIZE)
        : [],
    receipts: support?.receipts ?? [],
    hasNextPage:
      (detail === "conversations"
        ? filteredReplies.length
        : (support?.length ?? 0)) >
      offset + PAGE_SIZE,
  };
}

export type WeeklyReviewView = Awaited<ReturnType<typeof loadWeeklyReview>>;

export async function loadAnalyticsTrends(
  userId: string,
  account: AnalyticsAccount,
  search: URLSearchParams,
  now = new Date()
) {
  if (!account.paid)
    throw new Response("Paid Analytics required", { status: 403 });
  const requested = search.get("weeks");
  const length =
    trendLengths.find((option) => String(option) === requested) ?? 4;
  const comparisonLength = length > 6 ? 4 : length;
  const latestWindow = weeklyWindow(account.timezone, now);
  const anchor = selectedAnalyticsWeek(
    account.timezone,
    search.get("period"),
    now
  );
  const current = anchor?.window ?? latestWindow;
  const isHistorical = current.start < latestWindow.start;
  const windows = [current, ...earlierWeeklyWindows(current, length * 2 - 1)];
  const [reviews, archives, performanceHistory] = await Promise.all([
    Promise.all(
      windows.map(async (window, index) => {
        const saved =
          index === 0 && !isHistorical
            ? await findCurrentWeeklyReview(userId, account, window, now)
            : window.end * 1000 >= +now - RETENTION_MS
              ? await findWeeklyReview(userId, window, null, true)
              : null;
        const evidence = parseWeeklyEvidence(
          saved?.evidence,
          account.pubkey,
          window
        );
        return { window, id: evidence ? (saved?.id ?? null) : null, evidence };
      })
    ),
    listWeeklyArchives(
      userId,
      account.pubkey,
      windows.at(-1)?.start ?? current.start,
      current.end
    ),
    loadPerformanceHistory(userId, account, windows, length),
  ]);
  const comparison = reviews.slice(0, comparisonLength);
  const [latest, ...previous] = comparison;
  const scope = latest?.evidence?.provenance;
  const repliesCovered = comparison.every(
    ({ evidence }) =>
      evidence?.conversations.status === "covered" &&
      sameWeeklyRelayScope(scope, evidence.provenance)
  );
  const supportCovered = comparison.every(
    ({ evidence }) =>
      evidence?.support.status === "covered" &&
      evidence.support_public_attribution &&
      sameWeeklyRelayScope(scope, evidence.provenance)
  );
  const historyFloor = weeklyHistoryFloor(
    now,
    latest?.evidence?.provenance?.coverage.retained_from ?? null
  );
  const repliesNow = latest?.evidence?.conversations.items ?? [];
  const audience =
    latest?.evidence?.conversations.count == null
      ? null
      : weeklyAudience(
          repliesNow,
          repliesCovered
            ? previous.flatMap(
                ({ evidence }) => evidence?.conversations.items ?? []
              )
            : null
        );
  const receiptsNow = latest?.evidence?.support.items ?? [];
  const supporters =
    latest?.evidence?.support_public_attribution &&
    latest.evidence.support.count != null
      ? supportParticipants(
          receiptsNow,
          supportCovered
            ? previous.flatMap(({ evidence }) => evidence?.support.items ?? [])
            : null
        )
      : null;
  const byBounds = new Map(
    archives.map((row) => [`${row.start}/${row.end}`, row])
  );
  const labelFormat = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: current.timezone,
  });
  const weekLabel = new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    timeZone: current.timezone,
  });
  const series = reviews.reverse().map(({ window, id, evidence }) => {
    const archive = byBounds.get(`${window.start}/${window.end}`);
    const fromArchive =
      archive &&
      (!evidence ||
        !keepsWeeklyCoverage(
          archive.totals.conversations,
          evidence.conversations.status
        ) ||
        !keepsWeeklyCoverage(archive.totals.support, evidence.support.status))
        ? archive
        : null;
    return {
      id: fromArchive ? null : id,
      label: window.label,
      shortLabel: weekLabel.format(window.start * 1000),
      period: weeklyDates(window).from,
      totals:
        fromArchive?.totals ??
        (evidence ? weeklyTotals(evidence, window) : null),
      outsideHistory: window.start < historyFloor,
      provenance: fromArchive
        ? fromArchive.provenance
        : (evidence?.provenance ?? null),
      archivedAt: fromArchive?.checkedAt ?? null,
    };
  });
  const weeks = series.slice(length);
  const preceding = series.slice(0, length);
  const rangeLabel = (index: number) =>
    labelFormat.formatRange(
      (windows[index + length - 1] ?? current).start * 1000,
      (windows[index] ?? current).end * 1000 - 1
    );
  return {
    length,
    comparisonLength,
    timezone: current.timezone,
    isHistorical,
    period: anchor?.from ?? null,
    audience,
    supporters,
    rangeLabel: rangeLabel(0),
    precedingLabel: rangeLabel(length),
    weeks,
    performanceHistory,
    metrics: {
      replies: compareWeeklyTrend(weeks, preceding, "replies"),
      sats: compareWeeklyTrend(weeks, preceding, "sats"),
    },
  };
}

export async function updateWeeklyReview(
  userId: string,
  account: AnalyticsAccount,
  form: FormData
) {
  if (!account.paid) return false;
  const intent = form.get("intent");
  const start = weeklyWindow(account.timezone, new Date()).start;
  if (intent === "focus") {
    const focus = form.get("focus");
    if (!isFocus(focus)) return false;
    await saveAnalyticsFocus(userId, focus);
    return true;
  }
  if (intent === "restore") {
    await restoreWeeklyDismissals(userId, start);
    return true;
  }
  if (
    intent !== "hide" &&
    intent !== "exposure" &&
    intent !== "evidence" &&
    intent !== "useful" &&
    intent !== "irrelevant" &&
    intent !== "finding-preference"
  )
    return false;
  const current = await loadWeeklyReview(
    userId,
    account,
    new URLSearchParams()
  );
  if (form.get("review") !== current.snapshot || current.snapshot === null)
    return false;
  if (intent === "finding-preference") {
    const [first, second] = current.comparison?.choices ?? [];
    const choice = form.get("choice");
    if (
      !first ||
      !second ||
      form.get("focus") !== current.focus ||
      form.get("first") !== first.id ||
      form.get("second") !== second.id ||
      (choice !== first.id && choice !== second.id)
    )
      return false;
    if (current.comparison?.answered) return true;
    return saveFindingPreference({
      userId,
      window: current.window,
      reviewId: current.snapshot,
      decision: {
        revision: current.findingRevision,
        focus: current.focus,
        rule: current.findingRule,
      },
      shownFirst: firstFindingApproach(userId, current.window.start),
      preferred: choice === current.lead?.id ? "goal" : "recency",
    });
  }
  if (intent === "hide") {
    const candidate = current.lead?.id;
    if (!candidate || form.get("candidate") !== candidate) return false;
    await hideWeeklyFinding(userId, start, candidate);
  }
  recordWeeklyFindingInteraction(
    intent,
    current.lead?.id ?? null,
    current.recency
  );
  logInfo("Weekly analytics interaction", {
    userId,
    week: current.window.start,
    intent,
    focus: current.focus,
    section:
      form.get("section") === "support"
        ? "support"
        : form.get("section") === "conversations"
          ? "conversations"
          : undefined,
    candidate: anonymizeCandidate(current.lead),
    review: current.snapshot,
    recency: hashID(current.recency),
    runnersUp: current.runnersUp.map((id) => hashID(id)),
    rule: current.findingRule,
  });
  return true;
}

function firstFindingApproach(userId: string, start: number): FindingApproach {
  const order =
    createHash("sha256")
      .update(`weekly-finding-order:${userId}:${start}`)
      .digest()[0] ?? 0;
  return order % 2 === 0 ? "goal" : "recency";
}

function hashID(id: string | null) {
  return id === null
    ? null
    : createHash("sha256").update(id).digest("hex").slice(0, 16);
}

function anonymizeCandidate(item: Activity | null) {
  return item
    ? { id: hashID(item.id), family: item.family, activeDays: item.activeDays }
    : null;
}
