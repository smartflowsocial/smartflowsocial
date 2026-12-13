import { logWarning } from "~/lib/error-logger.server";

import {
  claimWeeklyHistoryCheck,
  findWeeklyReview,
  saveWeeklyReview,
} from "./data/weekly-review-store.server";
import { keepsWeeklyCoverage } from "./weekly-coverage";
import {
  parseWeeklyEvidence,
  readWeeklyEvidence,
} from "./weekly-evidence.server";
import { recoverMissingPerformance } from "./weekly-performance.server";
import type { ReviewWindow, WeeklyEvidence } from "./weekly-review";
import { earlierWeeklyWindows } from "./weekly-window.server";

const DAY_MS = 86_400_000;
const RETAINED_WEEKS = 3;
const families = ["conversations", "support"] as const;

/** Match the weekly endpoint's maximum lookback even if a saved source used a wider retention setting. */
export function weeklyHistoryFloor(now: Date, sourceFloor: number | null) {
  return Math.max(Math.floor((+now - 32 * DAY_MS) / 1000), sourceFloor ?? 0);
}

function preservesEvidence(
  prior: WeeklyEvidence | null,
  incoming: WeeklyEvidence
) {
  if (!prior) return true;
  return families.every((family) =>
    keepsWeeklyCoverage(prior[family].status, incoming[family].status)
  );
}

interface Recovery {
  status: "done" | "busy" | "unavailable";
  checked: number;
  recovered: number;
  failed: number;
  performanceRecovered?: number;
}

function recovery(status: Recovery["status"]): Recovery {
  return { status, checked: 0, recovered: 0, failed: 0 };
}

export async function recoverWeeklyHistory(
  userId: string,
  pubkey: string,
  current: ReviewWindow,
  now: Date,
  sourceFloor?: number
): Promise<Recovery> {
  const manual = sourceFloor === undefined;
  if (manual && !(await claimWeeklyHistoryCheck(userId, now)))
    return recovery("busy");
  if (manual) {
    const currentRead = await readWeeklyEvidence(pubkey, current, 2300);
    sourceFloor = currentRead.evidence?.provenance?.coverage.retained_from;
    if (sourceFloor === undefined) {
      const oldest = weeklyHistoryFloor(now, null);
      const windows = earlierWeeklyWindows(current, RETAINED_WEEKS).filter(
        (window) => window.start >= oldest
      );
      const performanceRecovered = await recoverMissingPerformance(
        userId,
        pubkey,
        windows
      );
      return performanceRecovered
        ? { ...recovery("done"), performanceRecovered }
        : recovery("unavailable");
    }
  }
  const floor = weeklyHistoryFloor(now, sourceFloor ?? null);
  const eligible = earlierWeeklyWindows(current, RETAINED_WEEKS)
    .filter((window) => window.start >= floor)
    .reverse();
  const preceding = await Promise.all(
    eligible.map(async (window) => {
      const saved = await findWeeklyReview(userId, window, null, true);
      return {
        window,
        checkedAt: saved?.checkedAt ?? null,
        evidence: parseWeeklyEvidence(saved?.evidence, pubkey, window),
      };
    })
  );
  const candidates = preceding
    .filter(
      ({ checkedAt, evidence }) =>
        !evidence ||
        (families.some((family) => evidence[family].status !== "covered") &&
          !!checkedAt &&
          +checkedAt <= +now - DAY_MS)
    )
    .sort((a, b) => +(a.checkedAt ?? 0) - +(b.checkedAt ?? 0))
    .slice(0, manual ? RETAINED_WEEKS : 1);
  if (!manual && candidates.length === 0) return recovery("done");
  if (!manual && !(await claimWeeklyHistoryCheck(userId, now)))
    return recovery("busy");

  const result = recovery("done");
  const performance = manual
    ? recoverMissingPerformance(userId, pubkey, eligible)
    : null;
  for (const candidate of candidates) {
    try {
      const { evidence } = await readWeeklyEvidence(
        pubkey,
        candidate.window,
        manual ? 2300 : 6500
      );
      if (!evidence?.provenance) {
        result.failed += 1;
        continue;
      }
      result.checked += 1;
      if (
        evidence.provenance.coverage.retained_from > candidate.window.start ||
        !preservesEvidence(candidate.evidence, evidence)
      )
        continue;
      const saved = await saveWeeklyReview(
        userId,
        candidate.window,
        evidence,
        now
      );
      if (saved === false) continue;
      if (
        families.some((family) => evidence[family].count !== null) &&
        evidence.revision !== candidate.evidence?.revision
      )
        result.recovered += 1;
    } catch (error) {
      result.failed += 1;
      logWarning("Weekly analytics history recovery failed", {
        userId,
        start: candidate.window.start,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const performanceRecovered = await performance;
  if (performanceRecovered) result.performanceRecovered = performanceRecovered;
  return result;
}

export type WeeklyRecovery = Awaited<ReturnType<typeof recoverWeeklyHistory>>;
