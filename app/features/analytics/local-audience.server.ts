import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

const audience = z.object({
  version: z.literal("local-audience-v1"),
  observed: z.unknown().optional(),
  qualified: z.unknown().optional(),
  follows: z.unknown().optional(),
});
const count = z.int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const measure = z.object({
  status: z.enum(["ready", "pending", "unknown", "stale", "unavailable"]),
  count: count.optional(),
  policy: z.string().optional(),
  observed_at: timestamp.optional(),
  computed_at: timestamp.optional(),
  generation: z.int().positive().optional(),
  expires_at: timestamp.optional(),
});
type Value = number | "Updating" | "Unknown" | "Out of date" | "Unavailable";
const missing = {
  pending: "Updating",
  stale: "Out of date",
  unknown: "Unknown",
  unavailable: "Unavailable",
} as const;

function readValue(raw: unknown, now: number, observed?: Value): Value {
  const result = measure.safeParse(raw);
  if (!result.success) return "Unavailable";
  const m = result.data;
  if (m.status !== "ready")
    return m.count === undefined ? missing[m.status] : "Unavailable";
  if (
    m.count === undefined ||
    !m.observed_at ||
    Date.parse(m.observed_at) > now
  )
    return "Unavailable";
  if (observed === undefined) {
    return m.policy === "local-valid-projected-edges-v1"
      ? m.count
      : "Unavailable";
  }
  if (
    typeof observed !== "number" ||
    m.count > observed ||
    !m.policy?.startsWith("local-qualified-genuine-v1/") ||
    !m.generation ||
    !m.expires_at ||
    !m.computed_at ||
    Date.parse(m.observed_at) > Date.parse(m.computed_at) ||
    Date.parse(m.computed_at) > now ||
    Date.parse(m.expires_at) <= Date.parse(m.computed_at)
  )
    return "Unavailable";
  return Date.parse(m.expires_at) > now ? m.count : "Out of date";
}

// This read is independent of historical comparisons and eligibility.
export async function readLocalAudience(pubkey: string) {
  const response = /^[0-9a-f]{64}$/.test(pubkey)
    ? await nostrmashRequest(`/api/v1/profiles/${pubkey}/audience`, {
        timeoutMs: 1200,
      })
    : null;
  const parsed = audience.safeParse(
    response?.status === 200 ? response.body : null
  );
  const now = Date.now();
  const data = parsed.success ? parsed.data : null;
  const observed = readValue(data?.observed, now);
  const follows = count.safeParse(data?.follows);
  const following: Value = follows.success
    ? follows.data
    : data && data.follows === undefined
      ? "Unknown"
      : "Unavailable";
  return {
    checkedAt: new Date(now).toISOString(),
    observed,
    qualified: readValue(data?.qualified, now, observed),
    following,
  };
}
