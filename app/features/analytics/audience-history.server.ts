import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { env } from "~/lib/env.server";

import {
  saveAudienceObservation,
  saveFollowerObservation,
} from "./data/follower-history.server";

const publicSummary = z.object({
  pubkey: z.string(),
  partial: z.boolean().optional(),
  stats: z.object({
    follower_count: z.int().nonnegative().max(2_147_483_647),
    availability: z.enum(["ready", "pending", "unknown"]).optional(),
  }),
});

const VERSION = "local-audience-v1";
const audienceEnvelope = z.object({
  version: z.literal(VERSION),
  observed: z.unknown(),
  qualified: z.unknown(),
});
const provenance = {
  observed_at: z.iso.datetime({ offset: true }).optional(),
  computed_at: z.iso.datetime({ offset: true }).optional(),
  policy: z.string().min(1).max(100).optional(),
  generation: z.int().nonnegative().optional(),
  reason: z.string().min(1).max(100).optional(),
};
const metric = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ready"),
    count: z.int().nonnegative(),
    ...provenance,
  }),
  z.object({
    status: z.enum(["pending", "stale", "unknown", "unavailable"]),
    count: z.never().optional(),
    ...provenance,
  }),
]);

function readMetric(payload: unknown) {
  const parsed = metric.safeParse(payload);
  return parsed.success
    ? parsed.data
    : { status: "unavailable", reason: "invalid_metric" };
}

async function captureVersionedAudience(
  userId: string,
  pubkey: string,
  checkedAt: Date
) {
  const response = await nostrmashRequest(
    `/api/v1/profiles/${pubkey}/audience`,
    { timeoutMs: 1800 }
  );
  const parsed = audienceEnvelope.safeParse(
    response?.status === 200 ? response.body : null
  );
  if (parsed.success) {
    await saveAudienceObservation(
      userId,
      VERSION,
      checkedAt,
      readMetric(parsed.data.observed),
      readMetric(parsed.data.qualified)
    );
  } else {
    const gap = {
      status: "unavailable",
      reason:
        response?.status === 200
          ? "invalid_audience_contract"
          : "audience_read_unavailable",
    };
    await saveAudienceObservation(userId, VERSION, checkedAt, gap, gap);
  }
}

async function captureLegacyFollowerObservation(
  userId: string,
  pubkey: string,
  checkedAt: Date
) {
  const response = await nostrmashRequest(
    `/api/v1/users/${pubkey}/summary?include_recent_notes=false`,
    { timeoutMs: 1800 }
  );
  const result = publicSummary.safeParse(
    response?.status === 200 ? response.body : null
  );
  if (!result.success || result.data.pubkey !== pubkey || result.data.partial)
    return;
  const { availability, follower_count: count } = result.data.stats;
  // Older backends can emit zero for a missing stats row. A positive legacy
  // count already identifies a stored value. Only a ready projection can
  // provide new zero observations with the same confidence.
  if (availability !== "ready" && (availability !== undefined || count === 0))
    return;
  await saveFollowerObservation(userId, count, checkedAt);
}

export async function captureFollowerObservation(
  userId: string,
  pubkey: string
) {
  const checkedAt = new Date();
  const legacy = captureLegacyFollowerObservation(userId, pubkey, checkedAt);
  if (env.ANALYTICS_VERSIONED_AUDIENCE_ENABLED === "true") {
    await Promise.all([
      legacy,
      captureVersionedAudience(userId, pubkey, checkedAt),
    ]);
  } else {
    await legacy;
  }
}
