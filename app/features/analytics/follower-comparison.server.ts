import { env } from "~/lib/env.server";

// Legacy rows have neither a dataset identity nor a measurement generation.
// The shared NostrMash service reset on this UTC day. Even two later rows
// cannot establish comparable coverage. Preserve them as dated snapshots.
const firstUnscopedDay = Date.UTC(2026, 11, 16);

export function followerComparisonHeld(
  observations: readonly { checkedAt: Date }[],
  origin = env.NOSTRMASH_BASE_URL
) {
  const base = origin?.trim().replace(/\/+$/, "");
  if (base && base !== "https://api.nostrmash.com") return false;
  return observations.some(({ checkedAt }) => +checkedAt >= firstUnscopedDay);
}
