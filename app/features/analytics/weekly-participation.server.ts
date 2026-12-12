import { logWarning } from "~/lib/error-logger.server";

import { WEEKLY_ARCHIVE_RETENTION_DAYS } from "./data/weekly-archive.server";
import {
  readWeeklyParticipation,
  saveWeeklyParticipation,
} from "./data/weekly-participation.server";
import { findWeeklyReview } from "./data/weekly-review-store.server";
import { parseWeeklyEvidence } from "./weekly-evidence.server";
import {
  compareWeeklyParticipation,
  hasCombinedCoverage,
  participationLookbacks,
  weeklyParticipation,
  type ParticipationLookback,
} from "./weekly-participation";
import type { ReviewWindow, WeeklyEvidence } from "./weekly-review";
import { earlierWeeklyWindows } from "./weekly-window.server";

export async function readParticipationLookback(
  userId: string,
  pubkey: string,
  window: ReviewWindow,
  count: ParticipationLookback,
  cutoff: Date
) {
  return Promise.all(
    earlierWeeklyWindows(window, count).map(async (earlier) => {
      if (earlier.end * 1000 < +cutoff) return null;
      const saved = await findWeeklyReview(userId, earlier, null, true);
      return parseWeeklyEvidence(saved?.evidence, pubkey, earlier);
    })
  );
}

async function archive(
  userId: string,
  evidence: WeeklyEvidence,
  window: ReviewWindow,
  lookback: ParticipationLookback,
  result: NonNullable<ReturnType<typeof compareWeeklyParticipation>>,
  checkedAt: Date
) {
  try {
    await saveWeeklyParticipation(
      userId,
      evidence.pubkey,
      window,
      lookback,
      result,
      checkedAt
    );
  } catch (error) {
    logWarning("Weekly Analytics participation could not be archived", {
      error: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

export async function captureWeeklyParticipation(
  userId: string,
  window: ReviewWindow,
  evidence: WeeklyEvidence,
  checkedAt: Date,
  cutoff: Date
) {
  if (!hasCombinedCoverage(evidence)) return;
  const current = weeklyParticipation(evidence, window);
  const previous = await readParticipationLookback(
    userId,
    evidence.pubkey,
    window,
    4,
    cutoff
  );
  await Promise.all(
    participationLookbacks.map(async (weeks) => {
      const result = compareWeeklyParticipation(
        current,
        evidence,
        previous,
        weeks
      );
      if (result)
        await archive(userId, evidence, window, weeks, result, checkedAt);
    })
  );
}

export async function loadWeeklyParticipation({
  userId,
  pubkey,
  window,
  lookback,
  data,
  previous,
  now,
  pinned,
}: {
  userId: string;
  pubkey: string;
  window: ReviewWindow;
  lookback: ParticipationLookback;
  data: WeeklyEvidence | null;
  previous: Array<WeeklyEvidence | null>;
  now: Date;
  pinned: boolean;
}) {
  const live = data ? weeklyParticipation(data, window) : null;
  const comparable = data
    ? compareWeeklyParticipation(live, data, previous, lookback)
    : null;
  if (data && comparable) {
    const { active, daily, returning, firstObserved } = comparable;
    if (!pinned) await archive(userId, data, window, lookback, comparable, now);
    return {
      active,
      daily,
      returning,
      firstObserved,
      observed: false,
      comparable: true,
      archivedAt: null,
    };
  }
  const saved =
    window.end * 1000 >= +now - WEEKLY_ARCHIVE_RETENTION_DAYS * 86_400_000
      ? await readWeeklyParticipation(userId, pubkey, window, lookback)
      : null;
  if (saved && (!pinned || saved.revisions[0] === data?.revision)) {
    return {
      active: saved.active,
      daily: saved.daily,
      returning: saved.returning,
      firstObserved: saved.firstObserved,
      observed: false,
      comparable: true,
      archivedAt: saved.checkedAt.toISOString(),
    };
  }
  return live
    ? {
        active: live.active.size,
        daily: live.daily,
        returning: null,
        firstObserved: null,
        observed: !live.covered,
        comparable: false,
        archivedAt: null,
      }
    : null;
}
