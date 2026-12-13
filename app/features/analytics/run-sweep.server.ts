import { isSubscriptionActiveForGating } from "~/features/payments/subscriptions.server";
import { env } from "~/lib/env.server";
import { logWarning } from "~/lib/error-logger.server";

import { recordPostSweep } from "./collection-metrics.server";
import { getTrackedContent } from "./data/content-catalog.server";
import {
  collectRecentPublicationInventory,
  createAnalyticsDirectory,
  indexRecentPublications,
  listRecentUncollectedPublications,
} from "./data/post-analytics-store.server";
import { createPostAnalyticsSource } from "./post-analytics-source.server";
import { probePostParity } from "./post-parity.server";
import {
  collectTrackedSnapshot,
  collectUserPostAnalytics,
  prefetchCanonicalSnapshots,
  runPostAnalyticsSweep,
  type CanonicalSnapshotSample,
  type SweepResult,
} from "./sweep";

function intEnv(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function postAnalyticsBatchSize(): number {
  return intEnv(env.POST_ANALYTICS_BATCH_SIZE, 40, 1, 500);
}

export function postAnalyticsConcurrency(): number {
  return intEnv(env.POST_ANALYTICS_CONCURRENCY, 4, 1, 8);
}

const VIEWER_SNAPSHOT_LIMIT = 4;
const VIEWER_RETRY_MS = 15 * 60_000;
const DETAIL_RETRY_MS = 60_000;
export const RECENT_POST_ANALYTICS_INTERVAL_MS = 5 * 60_000;

/**
 * Check a bounded set of tracked notes when the viewer opens the page.
 */
export async function collectViewerPostAnalytics(
  userId: string,
  selected: string | null = null
): Promise<boolean> {
  try {
    if (!(await isSubscriptionActiveForGating(userId))) return false;
    const directory = createAnalyticsDirectory(isSubscriptionActiveForGating);
    const source = createPostAnalyticsSource({
      pageLimit: 30,
      timeoutMs: 2_000,
    });
    if (selected) {
      const target = await getTrackedContent(userId, selected);
      if (target) {
        const now = new Date(Date.now());
        return (
          (await collectTrackedSnapshot(
            source,
            directory,
            {
              userId,
              nostrEventId: target.nostrEventId,
              postId: target.postId,
            },
            now,
            new Date(now.getTime() - DETAIL_RETRY_MS)
          )) === "unavailable"
        );
      }
    }
    const notesSync = await directory.getSync(userId, "notes");
    const checkedBefore = new Date(Date.now() - VIEWER_RETRY_MS);
    const discover =
      !notesSync ||
      (!notesSync.backfillComplete &&
        !notesSync.nextCursor &&
        notesSync.updatedAt < checkedBefore.getTime());
    const concurrency = postAnalyticsConcurrency();
    const result = await collectUserPostAnalytics(source, directory, userId, {
      snapshotLimit: Math.min(VIEWER_SNAPSHOT_LIMIT, concurrency),
      concurrency,
      checkedBefore,
      discover,
      stream: "notes",
    });
    return result.unavailable;
  } catch (error) {
    logWarning("Viewer post analytics collection failed", {
      error: error instanceof Error ? error.message : String(error),
      userId,
    });
    return true;
  }
}

export async function runPaidPostAnalyticsSweep(): Promise<SweepResult> {
  let sample: CanonicalSnapshotSample | undefined;
  let active: string[] = [];
  try {
    const result = await runPostAnalyticsSweep(
      createPostAnalyticsSource(),
      createAnalyticsDirectory(isSubscriptionActiveForGating),
      {
        batchSize: postAnalyticsBatchSize(),
        concurrency: postAnalyticsConcurrency(),
        onCanonicalSnapshot: (snapshot) => {
          sample ??= snapshot;
        },
        onActiveAccounts: (accounts) => {
          active = accounts;
        },
      }
    );
    recordPostSweep(true);
    if (sample) await probePostParity(sample);
    try {
      await collectRecentPublicationInventory(active, new Date());
    } catch (error) {
      logWarning("Analytics publication inventory unavailable", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return result;
  } catch (error) {
    recordPostSweep(false);
    logWarning("Post analytics sweep failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

export async function runRecentPostAnalyticsSweep(now = new Date()) {
  const checkedBefore = new Date(
    +now - (RECENT_POST_ANALYTICS_INTERVAL_MS - 30_000)
  );
  const recent = await listRecentUncollectedPublications(now, checkedBefore, 8);
  if (!recent.length) return;
  const eligible = new Map(
    await Promise.all(
      [...new Set(recent.map(({ userId }) => userId))].map(
        async (id) => [id, await isSubscriptionActiveForGating(id)] as const
      )
    )
  );
  const targets = recent.filter((target) => eligible.get(target.userId));
  if (!targets.length) return;
  await indexRecentPublications(targets);
  const directory = createAnalyticsDirectory(isSubscriptionActiveForGating);
  const source = createPostAnalyticsSource({ timeoutMs: 2000 });
  const concurrency = Math.min(4, postAnalyticsConcurrency());
  const prefetched = await prefetchCanonicalSnapshots(
    source,
    targets,
    concurrency
  );
  let failures = 0;
  for (let offset = 0; offset < targets.length; offset += concurrency) {
    const results = await Promise.allSettled(
      targets
        .slice(offset, offset + concurrency)
        .map(({ userId, nostrEventId, postId }) =>
          collectTrackedSnapshot(
            source,
            directory,
            { userId, nostrEventId, postId },
            now,
            checkedBefore,
            undefined,
            prefetched.get(nostrEventId)
          )
        )
    );
    failures += results.filter((result) => result.status === "rejected").length;
  }
  if (failures)
    logWarning("Recent post analytics snapshots could not be saved", {
      failures,
    });
}
