import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

const response = z.object({
  pubkey: z.string(),
  timezone: z.string(),
  measured_at: z.iso.datetime({ offset: true }),
  start: z.int().positive(),
  end: z.int().positive(),
  followers: z.int().nonnegative(),
  limited: z.boolean(),
  activity_scope: z
    .enum(["public_activity", "posting", "posting_sample"])
    .default("public_activity"),
  sample_size: z.int().positive().nullish(),
  buckets: z
    .array(
      z.object({
        weekday: z.int().min(1).max(7),
        hour: z.int().min(0).max(21).multipleOf(3),
        occurrences: z.int().min(0).max(4),
        observed: z.int().min(0).max(4),
        active: z.number().nonnegative().nullable(),
        status: z.enum(["covered", "observed", "pending", "suppressed"]),
      })
    )
    .max(56),
});

export async function loadFollowerActivity(pubkey: string, timezone: string) {
  const query = new URLSearchParams({ timezone, activity_scope: "auto" });
  const result = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/follower-activity?${query}`,
    { timeoutMs: 5300 }
  );
  const parsed = response.safeParse(
    result?.status === 200 ? result.body : null
  ).data;
  return parsed?.pubkey === pubkey &&
    parsed.timezone === timezone &&
    (parsed.activity_scope !== "posting_sample" ||
      (parsed.sample_size != null && parsed.sample_size <= parsed.followers))
    ? parsed
    : null;
}

export type FollowerActivityView = NonNullable<
  Awaited<ReturnType<typeof loadFollowerActivity>>
>;
