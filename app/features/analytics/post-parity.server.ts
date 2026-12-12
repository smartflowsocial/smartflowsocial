import {
  createNostrMashAnalyticsClient,
  type NostrMashAnalyticsClient,
} from "~/features/nostrmash/api.server";
import type { EventCountsSnapshot } from "~/features/nostrmash/parse";
import { logWarning } from "~/lib/error-logger.server";

import {
  parityMetrics,
  recordPostParity,
  type ParityMetric,
  type ParityResult,
} from "./collection-metrics.server";
import type { CanonicalSnapshotSample } from "./sweep";

const countFields = {
  reactions: "reactionCount",
  replies: "replyCount",
  reposts: "repostCount",
  zaps: "zapCount",
  msats: "zapMsats",
} as const satisfies Record<ParityMetric, keyof EventCountsSnapshot>;

export async function comparePostSnapshot(
  sample: CanonicalSnapshotSample,
  source: Pick<NostrMashAnalyticsClient, "readCounts" | "readNoteSummary">
): Promise<ParityResult> {
  const counts = await source.readCounts(sample.eventId);
  if (!counts) return { status: "unavailable" };
  const rechecked = await source.readNoteSummary(sample.eventId);
  if (!rechecked.counts) return { status: "unavailable" };
  const latest = rechecked.counts;
  if (
    parityMetrics.some(
      (metric) =>
        sample.counts[countFields[metric]] !== latest[countFields[metric]]
    )
  ) {
    return { status: "changed_during_check" };
  }
  const different = parityMetrics.filter(
    (metric) =>
      sample.counts[countFields[metric]] !== counts[countFields[metric]]
  );
  return different.length > 0
    ? { status: "different", metrics: different }
    : { status: "matched" };
}

export async function probePostParity(sample: CanonicalSnapshotSample) {
  const source = createNostrMashAnalyticsClient({ timeoutMs: 1800 });
  let result: ParityResult;
  try {
    result = await comparePostSnapshot(sample, source);
  } catch {
    result = { status: "unavailable" };
  }
  recordPostParity(result);
  if (result.status === "different") {
    logWarning("Analytics note count endpoints disagreed", {
      note: sample.eventId.slice(0, 12),
      metrics: result.metrics,
    });
  }
}
