import { Counter, Gauge, Histogram } from "prom-client";

import { singleton } from "~/lib/singleton.server";

import type { SnapshotCheck } from "./sweep";
import type { WeeklyEvidence } from "./weekly-review";

const weeklyRefreshes = singleton(
  "analyticsWeeklyRefreshes",
  () =>
    new Counter({
      name: "analytics_weekly_refreshes_total",
      help: "Weekly refresh results by plan, indexed evidence family, and coverage state",
      labelNames: ["plan", "family", "status"] as const,
    })
);

const weeklyLatency = singleton(
  "analyticsWeeklyRefreshLatency",
  () =>
    new Histogram({
      name: "analytics_weekly_refresh_duration_seconds",
      help: "Elapsed time for a claimed weekly refresh through the source read and persistence",
      labelNames: ["plan", "outcome"] as const,
      buckets: [0.1, 0.25, 0.5, 1, 2, 4, 8, 15],
    })
);

const weeklyFindingInteractions = singleton(
  "analyticsWeeklyFindingInteractions",
  () =>
    new Counter({
      name: "analytics_weekly_finding_interactions_total",
      help: "Weekly finding interactions grouped by agreement with the recency-only candidate",
      labelNames: ["action", "recency"] as const,
    })
);

const webVitals = singleton(
  "analyticsDocumentWebVitals",
  () =>
    new Histogram({
      name: "analytics_document_web_vital_seconds",
      help: "Web Vitals for initial signed-in Analytics documents",
      labelNames: ["metric", "device"] as const,
      buckets: [
        0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 0.8, 1, 1.5, 2, 2.5, 4, 8, 15, 30, 60,
      ],
    })
);

export function recordAnalyticsWebVital(
  metric: "LCP" | "INP",
  device: "mobile" | "other",
  milliseconds: number
) {
  webVitals.observe({ metric, device }, milliseconds / 1000);
}

export function recordWeeklyFindingInteraction(
  action: "exposure" | "evidence" | "useful" | "irrelevant" | "hide",
  lead: string | null,
  recency: string | null
) {
  weeklyFindingInteractions.inc({
    action,
    recency:
      lead === null ? "missing" : lead === recency ? "same" : "different",
  });
}

const postSweeps = singleton(
  "analyticsPostSweeps",
  () =>
    new Counter({
      name: "analytics_post_sweeps_total",
      help: "Completed SmartFlowSocial paid post analytics sweep attempts",
      labelNames: ["outcome"] as const,
    })
);

const lastSuccessfulSweep = singleton(
  "analyticsLastSuccessfulPostSweep",
  () =>
    new Gauge({
      name: "analytics_post_sweep_last_success_timestamp_seconds",
      help: "Unix timestamp of the last completed paid post analytics sweep on this process",
    })
);

const postSnapshotOutcomes = singleton(
  "analyticsPostSnapshotOutcomes",
  () =>
    new Counter({
      name: "analytics_post_snapshot_checks_total",
      help: "Post snapshot checks by data source or availability after any required observation write",
      labelNames: ["outcome"] as const,
    })
);

const postParityChecks = singleton(
  "analyticsPostParityChecks",
  () =>
    new Counter({
      name: "analytics_post_parity_checks_total",
      help: "Checks of saved canonical post snapshots against both NostrMash count routes",
      labelNames: ["outcome"] as const,
    })
);

const postFirstCollection = singleton(
  "analyticsPostFirstCollection",
  () =>
    new Histogram({
      name: "analytics_post_first_collection_seconds",
      help: "Elapsed time at each stage of the first canonical snapshot for recent SmartFlow publications",
      labelNames: ["stage"] as const,
      buckets: [
        5, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 86400,
      ],
    })
);

export function recordFirstCanonicalTiming({
  publishedAt,
  indexedAt,
  completedAt,
}: {
  publishedAt: Date;
  indexedAt: Date;
  completedAt: Date;
}) {
  if (indexedAt >= publishedAt)
    postFirstCollection.observe(
      { stage: "publish_to_index" },
      (+indexedAt - +publishedAt) / 1000
    );
  postFirstCollection.observe(
    { stage: "index_to_snapshot" },
    (+completedAt - +indexedAt) / 1000
  );
  postFirstCollection.observe(
    { stage: "publish_to_snapshot" },
    (+completedAt - +publishedAt) / 1000
  );
}

export const collectionInventoryStates = [
  "canonical",
  "cached",
  "index_miss",
  "not_checked",
  "unavailable",
] as const;
export type CollectionInventoryState =
  (typeof collectionInventoryStates)[number];

const recentPublications = singleton(
  "analyticsRecentPublications",
  () =>
    new Gauge({
      name: "analytics_post_recent_publications",
      help: "Eligible SmartFlow publications in the last 48 hours by collection state",
      labelNames: ["state"] as const,
    })
);

const oldestRecentPublication = singleton(
  "analyticsOldestRecentPublication",
  () =>
    new Gauge({
      name: "analytics_post_oldest_recent_publication_seconds",
      help: "Age of the oldest eligible recent publication by collection state",
      labelNames: ["state"] as const,
    })
);

export function recordCollectionInventory(
  rows: Array<{
    state: CollectionInventoryState;
    total: number;
    oldestAge: number;
  }>
) {
  const byState = new Map(rows.map((row) => [row.state, row]));
  for (const state of collectionInventoryStates) {
    recentPublications.set({ state }, byState.get(state)?.total ?? 0);
    oldestRecentPublication.set({ state }, byState.get(state)?.oldestAge ?? 0);
  }
}

export const parityMetrics = [
  "reactions",
  "replies",
  "reposts",
  "zaps",
  "msats",
] as const;
export type ParityMetric = (typeof parityMetrics)[number];
export type ParityResult =
  | { status: "matched" | "changed_during_check" | "unavailable" }
  | { status: "different"; metrics: ParityMetric[] };

const postParityDifferences = singleton(
  "analyticsPostParityDifferences",
  () => {
    const counter = new Counter({
      name: "analytics_post_parity_differences_total",
      help: "Differences by metric when the saved and repeated note summary agree",
      labelNames: ["metric"] as const,
    });
    for (const metric of parityMetrics) counter.inc({ metric }, 0);
    return counter;
  }
);

export function recordWeeklyRefresh(
  paid: boolean,
  evidence: WeeklyEvidence | null,
  elapsedSeconds: number
) {
  const plan = paid ? "paid" : "free";
  for (const family of ["conversations", "support"] as const) {
    weeklyRefreshes.inc({
      plan,
      family,
      status: evidence?.[family].status ?? "unavailable",
    });
  }
  weeklyLatency.observe(
    { plan, outcome: evidence ? "saved" : "failed" },
    elapsedSeconds
  );
}

export function recordPostSweep(completed: boolean) {
  postSweeps.inc({ outcome: completed ? "completed" : "failed" });
  if (completed) lastSuccessfulSweep.setToCurrentTime();
}

export function recordSnapshotCheck(outcome: SnapshotCheck) {
  postSnapshotOutcomes.inc({ outcome });
}

export function recordPostParity(result: ParityResult) {
  postParityChecks.inc({ outcome: result.status });
  if (result.status === "different") {
    for (const metric of result.metrics) postParityDifferences.inc({ metric });
  }
}
