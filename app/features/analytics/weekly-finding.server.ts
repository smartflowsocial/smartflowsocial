import { logWarning } from "~/lib/error-logger.server";

import {
  findPreviousWeeklyRevision,
  storeWeeklyFinding,
} from "./data/weekly-review-store.server";
import { keepsWeeklyCoverage } from "./weekly-coverage";
import { parseWeeklyEvidence } from "./weekly-evidence.server";
import {
  chooseWeeklyFinding,
  replayWeeklyFinding,
  sameFinding,
} from "./weekly-finding";
import {
  weeklyTotals,
  type Activity,
  type Focus,
  type ReviewWindow,
  type WeeklyEvidence,
} from "./weekly-review";

export async function resolveWeeklyFinding({
  userId,
  snapshot,
  data,
  activities,
  focus,
  dismissed,
  now,
  historical,
  stale,
  overview,
}: {
  userId: string;
  snapshot: { id: string; findingDecision: unknown } | null;
  data: WeeklyEvidence | null;
  activities: Activity[];
  focus: Focus;
  dismissed: string[];
  now: Date;
  historical: boolean;
  stale: boolean;
  overview: boolean;
}) {
  const revision = data?.revision ?? "";
  const saved = replayWeeklyFinding(
    snapshot?.findingDecision,
    revision,
    activities
  );
  if (historical && saved) return saved;

  const allowed = {
    conversations: !stale && data?.conversations.count != null,
    support: !stale && data?.support.count != null,
  };
  const selected = chooseWeeklyFinding(
    revision,
    focus,
    activities,
    dismissed,
    allowed
  );
  if (
    snapshot &&
    overview &&
    (allowed.conversations || allowed.support) &&
    !sameFinding(saved?.decision, selected.decision)
  ) {
    try {
      await storeWeeklyFinding(
        userId,
        snapshot.id,
        selected.decision,
        now,
        historical
      );
    } catch (error) {
      logWarning("Weekly Analytics finding could not be saved", {
        reviewId: snapshot.id,
        error: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }
  return selected;
}

export async function readWeeklyCorrection(
  userId: string,
  window: ReviewWindow,
  current: WeeklyEvidence,
  capturedAt: Date
) {
  const row = await findPreviousWeeklyRevision(userId, window, capturedAt);
  const prior = parseWeeklyEvidence(row?.evidence, current.pubkey, window);
  if (!prior || prior.revision === current.revision) return null;

  const before = weeklyTotals(prior, window);
  const after = weeklyTotals(current, window);
  const metrics = [
    { key: "replies", family: "conversations" },
    { key: "receipts", family: "support" },
    { key: "sats", family: "support" },
  ] as const;
  const changes = metrics.flatMap(({ key, family }) => {
    const previous = before[key];
    const current = after[key];
    return previous !== null &&
      current !== null &&
      previous !== current &&
      keepsWeeklyCoverage(before[family], after[family])
      ? [{ metric: key, previous, current }]
      : [];
  });
  return changes.length
    ? { checkedAt: capturedAt.toISOString(), changes }
    : null;
}
