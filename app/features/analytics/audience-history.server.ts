import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import { saveFollowerObservation } from "./data/follower-history.server";

const publicSummary = z.object({
  pubkey: z.string(),
  partial: z.boolean().optional(),
  stats: z.object({ follower_count: z.int().nonnegative().max(2_147_483_647) }),
});

export async function captureFollowerObservation(
  userId: string,
  pubkey: string
) {
  const checkedAt = new Date();
  const response = await nostrmashRequest(
    `/api/v1/users/${pubkey}/summary?include_recent_notes=false`,
    { timeoutMs: 1800 }
  );
  const result = publicSummary.safeParse(
    response?.status === 200 ? response.body : null
  );
  if (!result.success || result.data.pubkey !== pubkey || result.data.partial)
    return;
  await saveFollowerObservation(
    userId,
    result.data.stats.follower_count,
    checkedAt
  );
}
