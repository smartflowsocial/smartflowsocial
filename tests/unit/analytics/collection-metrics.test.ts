import { register } from "prom-client";
import { expect, it } from "vitest";

import {
  recordCollectionInventory,
  recordFirstCanonicalTiming,
  recordPostParity,
  recordPostSweep,
  recordSnapshotCheck,
  recordWeeklyRefresh,
} from "~/features/analytics/collection-metrics.server";
import type { WeeklyEvidence } from "~/features/analytics/weekly-review";

it("exports weekly coverage, snapshot sources, and the sweep heartbeat without account labels", async () => {
  const evidence: WeeklyEvidence = {
    pubkey: "a".repeat(64),
    revision: "b".repeat(64),
    start: 10,
    end: 20,
    coverage_start: 10,
    conversations: { status: "observed", count: 1, items: [] },
    support: { status: "limited", count: null, items: [] },
  };
  recordWeeklyRefresh(true, evidence, 0.1);
  recordWeeklyRefresh(false, null, 2);
  recordSnapshotCheck("nostrmash");
  recordSnapshotCheck("nostr_cache");
  recordSnapshotCheck("missing");
  recordSnapshotCheck("unavailable");
  recordPostSweep(false);

  const before = await register.metrics();
  expect(before).toMatch(
    /analytics_post_sweep_last_success_timestamp_seconds 0/
  );
  recordPostSweep(true);
  const metrics = await register.metrics();
  expect(metrics).toContain(
    'analytics_weekly_refreshes_total{plan="paid",family="conversations",status="observed"} 1'
  );
  expect(metrics).toContain(
    'analytics_weekly_refreshes_total{plan="paid",family="support",status="limited"} 1'
  );
  expect(metrics).toContain(
    'analytics_weekly_refreshes_total{plan="free",family="support",status="unavailable"} 1'
  );
  expect(metrics).toContain(
    'analytics_weekly_refresh_duration_seconds_count{plan="paid",outcome="saved"} 1'
  );
  for (const outcome of [
    "nostrmash",
    "nostr_cache",
    "missing",
    "unavailable",
  ]) {
    expect(metrics).toContain(
      `analytics_post_snapshot_checks_total{outcome="${outcome}"} 1`
    );
  }
  expect(metrics).toContain('analytics_post_sweeps_total{outcome="failed"} 1');
  expect(metrics).toMatch(
    /analytics_post_sweep_last_success_timestamp_seconds [1-9]/
  );
  expect(metrics).not.toContain(evidence.pubkey);
});

it("counts a parity check and each metric that differed", async () => {
  recordPostParity({ status: "matched" });
  recordPostParity({ status: "different", metrics: ["reactions", "msats"] });

  const metrics = await register.metrics();
  expect(metrics).toContain(
    'analytics_post_parity_checks_total{outcome="matched"} 1'
  );
  expect(metrics).toContain(
    'analytics_post_parity_checks_total{outcome="different"} 1'
  );
  expect(metrics).toContain(
    'analytics_post_parity_differences_total{metric="reactions"} 1'
  );
  expect(metrics).toContain(
    'analytics_post_parity_differences_total{metric="msats"} 1'
  );
  for (const metric of ["replies", "reposts", "zaps"]) {
    expect(metrics).toContain(
      `analytics_post_parity_differences_total{metric="${metric}"} 0`
    );
  }
});

it("reports separate stages and clears empty inventory states", async () => {
  recordFirstCanonicalTiming({
    publishedAt: new Date(1000),
    indexedAt: new Date(2000),
    completedAt: new Date(6000),
  });
  recordFirstCanonicalTiming({
    publishedAt: new Date(2000),
    indexedAt: new Date(1000),
    completedAt: new Date(5000),
  });
  recordCollectionInventory([
    { state: "index_miss", total: 3, oldestAge: 333 },
  ]);
  const metrics = await register.metrics();
  expect(metrics).toContain(
    'analytics_post_first_collection_seconds_count{stage="publish_to_index"} 1'
  );
  expect(metrics).toContain(
    'analytics_post_first_collection_seconds_sum{stage="index_to_snapshot"} 8'
  );
  expect(metrics).toContain(
    'analytics_post_recent_publications{state="index_miss"} 3'
  );
  expect(metrics).toContain(
    'analytics_post_oldest_recent_publication_seconds{state="index_miss"} 333'
  );
  recordCollectionInventory([]);
  expect(await register.metrics()).toContain(
    'analytics_post_recent_publications{state="index_miss"} 0'
  );
});
