import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import { prisma } from "~/lib/prisma.server";

import type { FindingApproach, FindingDecision } from "../weekly-finding";
import type {
  Focus,
  ReviewWindow,
  WeeklyEvidence,
  WeeklyTotals,
} from "../weekly-review";
import { recentAnalyticsInterest } from "../weekly-window.server";

import { canSaveAnalyticsHistory } from "./history-lock.server";
import { saveWeeklyArchive } from "./weekly-archive.server";

export function getAnalyticsUser(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      npub: true,
      timezone: true,
      analyticsFocus: true,
      analyticsRequestedAt: true,
    },
  });
}

const DAY_MS = 86_400_000;

export async function nextWeeklyCheckAt(userId: string) {
  const account = await prisma.user.findUnique({
    where: { id: userId },
    select: { analyticsNextCheckAt: true },
  });
  return account?.analyticsNextCheckAt ?? null;
}

export function requestWeeklyAnalytics(userId: string, key: string, now: Date) {
  return prisma.$transaction([
    prisma.user.updateMany({
      where: {
        id: userId,
        OR: [
          { analyticsReviewKey: null },
          { analyticsReviewKey: { not: key } },
        ],
      },
      data: {
        analyticsReviewKey: key,
        analyticsNextCheckAt: now,
        analyticsRequestedAt: now,
      },
    }),
    prisma.user.updateMany({
      where: {
        id: userId,
        OR: [
          { analyticsRequestedAt: null },
          { analyticsRequestedAt: { lt: new Date(now.getTime() - DAY_MS) } },
        ],
      },
      data: { analyticsRequestedAt: now },
    }),
  ]);
}

export async function claimWeeklyAnalytics(
  userId: string,
  key: string,
  now: Date,
  updateKey: boolean
) {
  const lease = new Date(now.getTime() + 15 * 60_000);
  const { count } = await prisma.user.updateMany({
    where: {
      id: userId,
      analyticsNextCheckAt: { lte: now },
      ...(updateKey ? {} : { analyticsReviewKey: key }),
    },
    data: { analyticsReviewKey: key, analyticsNextCheckAt: lease },
  });
  return count ? lease : null;
}

export function finishWeeklyAnalytics(
  userId: string,
  key: string,
  lease: Date,
  next: Date
) {
  return prisma.user.updateMany({
    where: { id: userId, analyticsReviewKey: key, analyticsNextCheckAt: lease },
    data: { analyticsNextCheckAt: next },
  });
}

export function listDueWeeklyAnalytics(now: Date) {
  const recentlyRequested = {
    analyticsRequestedAt: { gte: recentAnalyticsInterest(now) },
  };
  return prisma.user.findMany({
    where: {
      ...(currentDeployment().mode === "self-hosted"
        ? recentlyRequested
        : {
            OR: [
              recentlyRequested,
              {
                analyticsRequestedAt: { not: null },
                Subscription: {
                  is: {
                    status: "ACTIVE",
                    planId: { not: "free" },
                    OR: [
                      { currentPeriodEnd: null },
                      { currentPeriodEnd: { gte: now } },
                      { Plan: { is: { enableLifetimeAccess: true } } },
                    ],
                  },
                },
              },
            ],
          }),
      analyticsNextCheckAt: { lte: now },
    },
    orderBy: [{ analyticsNextCheckAt: "asc" }, { id: "asc" }],
    select: { id: true },
    take: 16,
  });
}

export async function claimWeeklyHistoryCheck(userId: string, now: Date) {
  const { count } = await prisma.user.updateMany({
    where: {
      id: userId,
      OR: [
        { analyticsHistoryNextCheckAt: null },
        { analyticsHistoryNextCheckAt: { lte: now } },
      ],
    },
    data: { analyticsHistoryNextCheckAt: new Date(+now + 5 * 60_000) },
  });
  return count === 1;
}

function reviewBounds(userId: string, window: ReviewWindow) {
  return {
    userId,
    startAt: new Date(window.start * 1000),
    endAt: new Date(window.end * 1000),
  };
}

export async function saveWeeklyReview(
  userId: string,
  window: ReviewWindow,
  source: WeeklyEvidence,
  checkedAt: Date,
  summary?: WeeklyTotals
) {
  const identity = {
    ...reviewBounds(userId, window),
    revision: summary ? `summary:${source.revision}` : source.revision,
  };
  return prisma.$transaction(async (tx) => {
    if (!(await canSaveAnalyticsHistory(tx, userId, identity.startAt)))
      return false;
    await tx.analyticsWeeklyReview.upsert({
      where: { userId_startAt_endAt_revision: identity },
      create: {
        ...identity,
        timezone: window.timezone,
        evidence: summary ? { ...summary } : { ...source },
        isDetailed: summary === undefined,
        checkedAt,
      },
      update: {},
    });
    const provenance = summary ? summary.provenance : source.provenance;
    if (provenance) {
      // Fill missing provenance at the same revision without changing the saved evidence.
      await tx.$executeRaw`
        UPDATE "AnalyticsWeeklyReview"
        SET "checkedAt" = GREATEST("checkedAt", ${checkedAt}),
            "evidence" = CASE
              WHEN "evidence"->>'provenance' IS NULL
              THEN jsonb_set("evidence", '{provenance}', ${JSON.stringify(provenance)}::jsonb)
              ELSE "evidence"
            END
        WHERE "userId" = ${identity.userId} AND "startAt" = ${identity.startAt}
          AND "endAt" = ${identity.endAt} AND "revision" = ${identity.revision}
          AND ("checkedAt" < ${checkedAt} OR "evidence"->>'provenance' IS NULL)
      `;
    } else {
      await tx.analyticsWeeklyReview.updateMany({
        where: { ...identity, checkedAt: { lt: checkedAt } },
        data: { checkedAt },
      });
    }
    if (!summary)
      await saveWeeklyArchive(tx, userId, window, source, checkedAt);
    return true;
  });
}

export async function findWeeklyReview(
  userId: string,
  window: ReviewWindow,
  review: string | null,
  detailed: boolean
) {
  return prisma.analyticsWeeklyReview.findFirst({
    where: {
      ...(review ? { userId, id: review } : reviewBounds(userId, window)),
      isDetailed: detailed,
    },
    orderBy: [{ checkedAt: "desc" }, { id: "desc" }],
  });
}

export function storeWeeklyFinding(
  userId: string,
  reviewId: string,
  decision: FindingDecision,
  decidedAt: Date,
  historical: boolean
) {
  return prisma.analyticsWeeklyReview.updateMany({
    where: {
      userId,
      id: reviewId,
      revision: decision.revision,
      isDetailed: true,
      OR: [
        { findingDecidedAt: null },
        ...(historical ? [] : [{ findingDecidedAt: { lt: decidedAt } }]),
      ],
    },
    data: { findingDecision: decision, findingDecidedAt: decidedAt },
  });
}

export function findPreviousWeeklyRevision(
  userId: string,
  window: ReviewWindow,
  capturedAt: Date
) {
  return prisma.analyticsWeeklyReview.findFirst({
    where: {
      ...reviewBounds(userId, window),
      isDetailed: true,
      capturedAt: { lt: capturedAt },
    },
    orderBy: [{ capturedAt: "desc" }, { id: "desc" }],
    select: { evidence: true },
  });
}

export function listWeeklyDismissals(userId: string, start: number) {
  return prisma.analyticsWeeklyDismissal.findMany({
    where: { userId, startAt: new Date(start * 1000) },
    select: { candidate: true },
  });
}

export function saveAnalyticsFocus(userId: string, focus: Focus) {
  return prisma.user.update({
    where: { id: userId },
    data: { analyticsFocus: focus },
  });
}

export function restoreWeeklyDismissals(userId: string, start: number) {
  return prisma.analyticsWeeklyDismissal.deleteMany({
    where: { userId, startAt: new Date(start * 1000) },
  });
}

export function hideWeeklyFinding(
  userId: string,
  start: number,
  candidate: string
) {
  return prisma.analyticsWeeklyDismissal.createMany({
    data: [{ userId, startAt: new Date(start * 1000), candidate }],
    skipDuplicates: true,
  });
}

export async function pruneWeeklyAnalyticsHistory(
  before: Date,
  dismissalsBefore: Date
) {
  await prisma.analyticsWeeklyReview.deleteMany({
    where: { endAt: { lt: before } },
  });
  await prisma.analyticsWeeklyDismissal.deleteMany({
    where: { startAt: { lt: dismissalsBefore } },
  });
  await prisma.analyticsFindingPreference.deleteMany({
    where: { recordedAt: { lt: before } },
  });
}

export function listPreviousWeeklyReviews(userId: string, start: number) {
  return prisma.analyticsWeeklyReview.findMany({
    where: {
      userId,
      isDetailed: true,
      startAt: { lt: new Date(start * 1000) },
    },
    orderBy: [{ startAt: "desc" }, { checkedAt: "desc" }, { id: "desc" }],
    distinct: ["startAt", "endAt"],
    select: {
      id: true,
      endAt: true,
      timezone: true,
      revision: true,
      findingDecision: true,
    },
    take: 6,
  });
}

export async function savedFindingPreference(userId: string, start: number) {
  return Boolean(
    await prisma.analyticsFindingPreference.findUnique({
      where: { userId_startAt: { userId, startAt: new Date(start * 1000) } },
      select: { userId: true },
    })
  );
}

export async function saveFindingPreference(input: {
  userId: string;
  window: ReviewWindow;
  reviewId: string;
  decision: Pick<FindingDecision, "revision" | "rule" | "focus">;
  preferred: FindingApproach;
  shownFirst: FindingApproach;
}) {
  const { userId, window, reviewId, decision, preferred, shownFirst } = input;
  const bounds = reviewBounds(userId, window);
  return prisma.$transaction(async (tx) => {
    if (!(await canSaveAnalyticsHistory(tx, userId, bounds.startAt)))
      return false;
    const review = await tx.analyticsWeeklyReview.findFirst({
      where: { ...bounds, isDetailed: true },
      orderBy: [{ checkedAt: "desc" }, { id: "desc" }],
      select: { id: true, revision: true },
    });
    if (review?.id !== reviewId || review.revision !== decision.revision)
      return false;
    await tx.analyticsFindingPreference.createMany({
      data: {
        userId,
        startAt: bounds.startAt,
        rule: decision.rule,
        focus: decision.focus,
        preferred,
        shownFirst,
      },
      skipDuplicates: true,
    });
    return true;
  });
}
