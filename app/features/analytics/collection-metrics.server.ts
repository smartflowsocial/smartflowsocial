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
