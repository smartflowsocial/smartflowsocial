import { env } from "~/lib/env.server";
import { logInfo } from "~/lib/error-logger.server";

import { audienceObservationVersion } from "./audience-observation";
import { pruneAudienceObservations } from "./data/follower-history.server";
import { followerTrendLengths } from "./follower-trends";

const expiryBatchSize = 1_000;
// A local 365-day window can include observations from 366 UTC days.
const minimumRetentionDays = Math.max(...followerTrendLengths) + 1;

export async function pruneVersionedAudienceHistory(now: Date) {
  const setting = env.ANALYTICS_VERSIONED_AUDIENCE_RETENTION_DAYS?.trim();
  if (!setting || setting === "0") return;

  const days = Number(setting);
  const cutoff = new Date(now);
  cutoff.setUTCHours(0, 0, 0, 0);
  cutoff.setUTCDate(cutoff.getUTCDate() - days + 1);
  if (
    !/^\d+$/.test(setting) ||
    !Number.isSafeInteger(days) ||
    days < minimumRetentionDays ||
    !Number.isFinite(+cutoff) ||
    cutoff.getUTCFullYear() < 1
  ) {
    throw new Error(
      `Versioned audience retention requires 0 or a whole number of UTC days of at least ${minimumRetentionDays}.`
    );
  }

  const deleted = await pruneAudienceObservations(cutoff, expiryBatchSize);
  if (deleted > 0) {
    logInfo("Versioned audience history expired", {
      version: audienceObservationVersion,
      cutoff: cutoff.toISOString(),
      deleted,
      limitReached: deleted === expiryBatchSize,
    });
  }
}
