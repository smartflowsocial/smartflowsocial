import { webcrypto as nodeWebcrypto } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";

import { config } from "dotenv";
import * as promClient from "prom-client";

// The bundle loads .env before module initialization (scripts/load-env.cjs).
// This call covers an unbundled run. It does not override variables already set.
config({ path: resolve(process.cwd(), ".env"), quiet: true });

// Ensure Web Crypto API exists for server-side code that expects browser crypto
if (!(globalThis as { crypto?: Crypto }).crypto?.getRandomValues) {
  (globalThis as { crypto: Crypto }).crypto = nodeWebcrypto as Crypto;
}

// Import and initialize the queue workers
import {
  scheduledPostsWorker,
  scheduledLongFormPostsWorker,
  postCheckerWorker,
  broadcastDmWorker,
} from "./app/features/posts/queues.server";

// Import outbox worker
import { startPublicationHealthMetrics } from "./app/features/posts/repositories/publication-health.server";
import { startOutboxWorker } from "./app/infra/outbox/outbox-worker.server";
import { getQueueInstance } from "./app/infra/queue";
import {
  noteWatchdogJobCompleted,
  startWatchdogHeartbeat,
} from "./app/infra/watchdog-heartbeat.server";
import { runRunwayLowNotifications } from "./app/features/posts/runway/runway-low-notifications.server";
import {
  RECENT_POST_ANALYTICS_INTERVAL_MS,
  runPaidPostAnalyticsSweep,
  runRecentPostAnalyticsSweep,
} from "./app/features/analytics/run-sweep.server";
import {
  pruneAnalyticsHistory,
  sweepWeeklyAnalytics,
} from "./app/features/analytics/weekly-review.server";
import { checkAndRenewSubscriptions } from "./app/features/payments/services/subscription-renewal.server";
import { purgeExpiredAccessData } from "./app/features/user/data/expired-access-data.server";
import { purgeRetainedRecords } from "./app/features/user/data/account-data.server";
import { processDueOwnedObjectDeletions } from "./app/features/user/data/account-object-cleanup.server";
import {
  expireBlossomReservations,
  getBlossomReservationDriftStats,
} from "./app/features/upload";

// Import centralized environment validation
// This validates env vars at module load time and exports typed config
import { env } from "./app/lib/env.server";
import { metricsDenialStatus } from "./app/lib/metrics/access.server";
import { logInfo, logWarning } from "./app/lib/error-logger.server";
import { updateRelayMetrics } from "./app/lib/metrics/relay-metrics.server";
import {
  setQueueOldestWaitingAgeSeconds,
  setQueueStatusDepth,
} from "./app/lib/queue-metrics.server";

// Initialize Sentry (safe no-op if not configured)
import { initSentry } from "./app/lib/sentry.server";
initSentry();

// Collect default metrics (CPU, memory, process info, etc.)
promClient.collectDefaultMetrics();

// Periodically export relay health into Prometheus gauges.
// Note: relay health is updated during publish; this just syncs the latest values into the registry.
const relayMetricsIntervalMs = 10_000;
updateRelayMetrics();
const relayMetricsInterval = setInterval(() => {
  try {
    updateRelayMetrics();
  } catch {
    // Best-effort: never crash the worker because metrics export failed.
  }
}, relayMetricsIntervalMs);

const queueBacklogMetricsIntervalMs = 10_000;
const queueBacklogMetricsInterval = setInterval(() => {
  void (async () => {
    try {
      const queueNames = [
        "scheduled-posts",
        "scheduled-longform-posts",
        "post-checker",
        "broadcast-dm",
      ] as const;
      for (const queueName of queueNames) {
        const queue = getQueueInstance(queueName);
        const counts = await queue.getJobCounts(
          "waiting",
          "active",
          "completed",
          "failed",
          "delayed"
        );
        const statuses: Record<string, number> = {
          waiting: counts["waiting"] ?? 0,
          active: counts["active"] ?? 0,
          completed: counts["completed"] ?? 0,
          failed: counts["failed"] ?? 0,
          delayed: counts["delayed"] ?? 0,
          paused: counts["paused"] ?? 0,
        };
        for (const [status, count] of Object.entries(statuses)) {
          setQueueStatusDepth(queueName, status, count);
        }

        const [oldestWaitingJob] = await queue.getJobs(["waiting"], 0, 0, true);
        const [oldestDelayedJob] = await queue.getJobs(["delayed"], 0, 0, true);
        const candidateTimestamps = [oldestWaitingJob, oldestDelayedJob]
          .map((job) =>
            job && typeof job.timestamp === "number" ? job.timestamp : null
          )
          .filter((timestamp): timestamp is number => timestamp !== null);
        if (candidateTimestamps.length === 0) {
          setQueueOldestWaitingAgeSeconds(queueName, 0);
        } else {
          const oldestTimestamp = Math.min(...candidateTimestamps);
          setQueueOldestWaitingAgeSeconds(
            queueName,
            (Date.now() - oldestTimestamp) / 1000
          );
        }
      }
    } catch {
      // Best-effort metrics collection.
    }
  })();
}, queueBacklogMetricsIntervalMs);

const expiredAccessCleanupInterval = setInterval(() => {
  void purgeExpiredAccessData().catch(() => {
    logWarning("Expired access record cleanup failed");
  });
}, 60 * 60_000);

const blossomReservationCleanupIntervalMs = 60_000;
const blossomReservationCleanupInterval = setInterval(() => {
  void (async () => {
    try {
      const expired = await expireBlossomReservations();
      const drift = await getBlossomReservationDriftStats();
      logInfo("Blossom reservation maintenance", {
        ...expired,
        reservedCount: drift.reservedCount,
        activeBatchCount: drift.activeBatchCount,
        oldestReservedCreatedAt: drift.oldestReservedCreatedAt?.toISOString(),
      });
    } catch {
      // Best-effort; reservation cleanup should never crash the worker.
    }
  })();
}, blossomReservationCleanupIntervalMs);

// Periodically send "runway low" push notifications to opted-in users.
// Per-user 24h throttle lives in the notification service, so running this more
// often than daily is safe and just makes notifications more timely.
const runwayLowIntervalMinutes = parseInt(
  env.RUNWAY_LOW_CRON_INTERVAL_MINUTES ?? "60",
  10
);
let runwayLowInterval: ReturnType<typeof setInterval> | null = null;
const runRunwayLowSweep = () => {
  void (async () => {
    try {
      const result = await runRunwayLowNotifications();
      logInfo("Runway-low sweep completed", { ...result });
    } catch (error) {
      logWarning("Runway-low sweep failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  })();
};
if (Number.isFinite(runwayLowIntervalMinutes) && runwayLowIntervalMinutes > 0) {
  const runwayLowIntervalMs = runwayLowIntervalMinutes * 60_000;
  // Delay the first run so the worker finishes booting (queues, DB pool) first.
  const runwayLowStartupDelay = setTimeout(runRunwayLowSweep, 60_000);
  runwayLowStartupDelay.unref?.();
  runwayLowInterval = setInterval(runRunwayLowSweep, runwayLowIntervalMs);
  logInfo("Runway-low scheduler started", {
    intervalMinutes: runwayLowIntervalMinutes,
  });
} else {
  logInfo("Runway-low scheduler disabled (RUNWAY_LOW_CRON_INTERVAL_MINUTES=0)");
}

const subscriptionRenewalIntervalMinutes = parseInt(
  env.SUBSCRIPTION_RENEWAL_INTERVAL_MINUTES ?? "60",
  10
);
let subscriptionRenewalInterval: ReturnType<typeof setInterval> | null = null;
let subscriptionRenewalInFlight = false;
const runSubscriptionRenewalSweep = () => {
  if (subscriptionRenewalInFlight) return;
  subscriptionRenewalInFlight = true;
  void (async () => {
    try {
      const result = await checkAndRenewSubscriptions();
      logInfo("Subscription renewal sweep completed", {
        checked: result.checked,
        expired: result.expired,
        renewalAttempted: result.renewalAttempted,
        renewalSuccess: result.renewalSuccess,
        renewalFailed: result.renewalFailed,
        disabled: result.disabled,
        success: result.success,
      });
    } catch (error) {
      logWarning("Subscription renewal sweep failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      subscriptionRenewalInFlight = false;
    }
  })();
};
if (
  Number.isFinite(subscriptionRenewalIntervalMinutes) &&
  subscriptionRenewalIntervalMinutes > 0
) {
  const subscriptionRenewalIntervalMs =
    subscriptionRenewalIntervalMinutes * 60_000;
  const subscriptionRenewalStartupDelay = setTimeout(
    runSubscriptionRenewalSweep,
    90_000
  );
  subscriptionRenewalStartupDelay.unref?.();
  subscriptionRenewalInterval = setInterval(
    runSubscriptionRenewalSweep,
    subscriptionRenewalIntervalMs
  );
  logInfo("Subscription renewal scheduler started", {
    intervalMinutes: subscriptionRenewalIntervalMinutes,
  });
} else {
  logInfo(
    "Subscription renewal scheduler disabled (SUBSCRIPTION_RENEWAL_INTERVAL_MINUTES=0)"
  );
}

const postAnalyticsIntervalMinutes = parseInt(
  env.POST_ANALYTICS_INTERVAL_MINUTES ?? "60",
  10
);
let postAnalyticsInterval: ReturnType<typeof setInterval> | null = null;
let recentPostAnalyticsInterval: ReturnType<typeof setInterval> | null = null;
let postAnalyticsInFlight = false;
let recentPostAnalyticsInFlight = false;
const runPostAnalyticsSweep = () => {
  if (postAnalyticsInFlight) return;
  postAnalyticsInFlight = true;
  void (async () => {
    try {
      const [posts, prune] = await Promise.allSettled([
        runPaidPostAnalyticsSweep(),
        pruneAnalyticsHistory(),
      ]);
      if (prune.status === "rejected") {
        logWarning("Weekly analytics history cleanup failed", {
          error: String(prune.reason),
        });
      }
      if (posts.status === "rejected") throw posts.reason;
      logInfo("Post analytics sweep completed", { ...posts.value });
    } catch (error) {
      logWarning("Post analytics sweep failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      postAnalyticsInFlight = false;
    }
  })();
};
if (
  Number.isFinite(postAnalyticsIntervalMinutes) &&
  postAnalyticsIntervalMinutes > 0
) {
  const postAnalyticsIntervalMs = postAnalyticsIntervalMinutes * 60_000;
  const postAnalyticsStartupDelay = setTimeout(runPostAnalyticsSweep, 120_000);
  postAnalyticsStartupDelay.unref?.();
  postAnalyticsInterval = setInterval(
    runPostAnalyticsSweep,
    postAnalyticsIntervalMs
  );
  recentPostAnalyticsInterval = setInterval(() => {
    if (recentPostAnalyticsInFlight) return;
    recentPostAnalyticsInFlight = true;
    void (async () => {
      try {
        await runRecentPostAnalyticsSweep();
      } catch (error) {
        logWarning("Recent post analytics sweep failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        recentPostAnalyticsInFlight = false;
      }
    })();
  }, RECENT_POST_ANALYTICS_INTERVAL_MS);
  recentPostAnalyticsInterval.unref?.();
  logInfo("Post analytics scheduler started", {
    intervalMinutes: postAnalyticsIntervalMinutes,
  });
} else {
  logInfo(
    "Post analytics scheduler disabled (POST_ANALYTICS_INTERVAL_MINUTES=0)"
  );
}

let weeklyAnalyticsInFlight = false;
const weeklyAnalyticsInterval = setInterval(() => {
  if (weeklyAnalyticsInFlight) return;
  weeklyAnalyticsInFlight = true;
  void sweepWeeklyAnalytics()
    .catch((error: unknown) =>
      logWarning("Weekly analytics sweep failed", { error: String(error) })
    )
    .finally(() => {
      weeklyAnalyticsInFlight = false;
    });
}, 60_000);

const financialRecordPurgeIntervalHours = parseInt(
  env.FINANCIAL_RECORD_PURGE_INTERVAL_HOURS ?? "24",
  10
);
let financialRecordPurgeInterval: ReturnType<typeof setInterval> | null = null;
let financialRecordPurgeInFlight = false;
const runFinancialRecordPurge = () => {
  if (financialRecordPurgeInFlight) return;
  financialRecordPurgeInFlight = true;
  void (async () => {
    try {
      const result = await purgeRetainedRecords();
      logInfo("Retained financial record purge completed", { ...result });
    } catch (error) {
      logWarning("Retained financial record purge failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      financialRecordPurgeInFlight = false;
    }
  })();
};
if (
  Number.isFinite(financialRecordPurgeIntervalHours) &&
  financialRecordPurgeIntervalHours > 0
) {
  const financialRecordPurgeIntervalMs =
    financialRecordPurgeIntervalHours * 60 * 60_000;
  const financialRecordPurgeStartupDelay = setTimeout(
    runFinancialRecordPurge,
    180_000
  );
  financialRecordPurgeStartupDelay.unref?.();
  financialRecordPurgeInterval = setInterval(
    runFinancialRecordPurge,
    financialRecordPurgeIntervalMs
  );
  logInfo("Retained financial record purge scheduled", {
    intervalHours: financialRecordPurgeIntervalHours,
  });
} else {
  logInfo(
    "Retained financial record purge disabled (FINANCIAL_RECORD_PURGE_INTERVAL_HOURS=0)"
  );
}

const ownedObjectDeletionIntervalSeconds = parseInt(
  env.OWNED_OBJECT_DELETION_INTERVAL_SECONDS ?? "60",
  10
);
let ownedObjectDeletionInterval: ReturnType<typeof setInterval> | null = null;
let ownedObjectDeletionInFlight = false;
const runOwnedObjectDeletionSweep = () => {
  if (ownedObjectDeletionInFlight) return;
  ownedObjectDeletionInFlight = true;
  void (async () => {
    try {
      await processDueOwnedObjectDeletions();
    } catch {
      logWarning("Owned object deletion sweep failed", {
        error: "sweep_error",
      });
    } finally {
      ownedObjectDeletionInFlight = false;
    }
  })();
};
if (
  Number.isFinite(ownedObjectDeletionIntervalSeconds) &&
  ownedObjectDeletionIntervalSeconds > 0
) {
  const ownedObjectDeletionIntervalMs =
    ownedObjectDeletionIntervalSeconds * 1000;
  const ownedObjectDeletionStartupDelay = setTimeout(
    runOwnedObjectDeletionSweep,
    15_000
  );
  ownedObjectDeletionStartupDelay.unref?.();
  ownedObjectDeletionInterval = setInterval(
    runOwnedObjectDeletionSweep,
    ownedObjectDeletionIntervalMs
  );
  logInfo("Owned object deletion sweep scheduled", {
    intervalSeconds: ownedObjectDeletionIntervalSeconds,
  });
} else {
  logInfo(
    "Owned object deletion sweep disabled (OWNED_OBJECT_DELETION_INTERVAL_SECONDS=0)"
  );
}

logInfo("BullMQ worker started");
logInfo("Workers initialized", {
  scheduledPostsWorker: !!scheduledPostsWorker,
  scheduledLongFormPostsWorker: !!scheduledLongFormPostsWorker,
  postCheckerWorker: !!postCheckerWorker,
  broadcastDmWorker: !!broadcastDmWorker,
});

// Expose Prometheus metrics endpoint (separate from web server process)
const workerMetricsPort = parseInt(env.WORKER_METRICS_PORT ?? "3011", 10);
const workerMetricsServer = createServer((req, res) => {
  void (async () => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname === "/healthcheck") {
      res.statusCode = 200;
      res.end("OK");
      return;
    }
    if (pathname !== "/metrics") {
      res.statusCode = 404;
      res.end("Not Found");
      return;
    }

    const denial = metricsDenialStatus(req, env);
    if (denial) {
      res.statusCode = denial;
      res.end();
      return;
    }

    res.statusCode = 200;
    res.setHeader("Content-Type", promClient.register.contentType);
    res.end(await promClient.register.metrics());
  })();
});

workerMetricsServer.listen(workerMetricsPort, "0.0.0.0", () => {
  logInfo("Worker metrics ready", { workerMetricsPort });
});

// Start outbox worker to drain events into BullMQ
const outboxWorkerInterval = startOutboxWorker();
const publicationHealthInterval = startPublicationHealthMetrics();
for (const queueWorker of [
  scheduledPostsWorker,
  scheduledLongFormPostsWorker,
  postCheckerWorker,
  broadcastDmWorker,
]) {
  queueWorker.on("completed", () => {
    noteWatchdogJobCompleted();
  });
}

const stopWatchdogHeartbeat = startWatchdogHeartbeat();
logInfo("Outbox worker started");

function shutdownWorker(signal: "SIGTERM" | "SIGINT"): void {
  logInfo("Worker shutting down...", { signal });
  if (outboxWorkerInterval) {
    clearInterval(outboxWorkerInterval);
  }
  clearInterval(publicationHealthInterval);
  stopWatchdogHeartbeat();
  if (runwayLowInterval) {
    clearInterval(runwayLowInterval);
  }
  if (subscriptionRenewalInterval) {
    clearInterval(subscriptionRenewalInterval);
  }
  if (postAnalyticsInterval) {
    clearInterval(postAnalyticsInterval);
  }
  if (recentPostAnalyticsInterval) {
    clearInterval(recentPostAnalyticsInterval);
  }
  if (financialRecordPurgeInterval) {
    clearInterval(financialRecordPurgeInterval);
  }
  if (ownedObjectDeletionInterval) {
    clearInterval(ownedObjectDeletionInterval);
  }
  clearInterval(weeklyAnalyticsInterval);
  clearInterval(relayMetricsInterval);
  clearInterval(queueBacklogMetricsInterval);
  clearInterval(blossomReservationCleanupInterval);
  clearInterval(expiredAccessCleanupInterval);
  workerMetricsServer.close();
  void scheduledPostsWorker.close();
  void scheduledLongFormPostsWorker.close();
  void broadcastDmWorker.close();
  void postCheckerWorker.close();
  void import("./app/infra/publishers/internal-nostr-publisher.server")
    .then(({ closeInternalPublisherConnections }) =>
      closeInternalPublisherConnections()
    )
    .catch(() => undefined)
    .finally(() => {
      process.exit(0);
    });
}

process.on("SIGTERM", () => {
  shutdownWorker("SIGTERM");
});

process.on("SIGINT", () => {
  shutdownWorker("SIGINT");
});
