import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import { readWeeklyProvenance } from "./weekly-coverage";
import type { ReviewWindow } from "./weekly-review";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const instant = z.int().nonnegative();
const reply = z.object({
  id: hex,
  at: instant,
  actor: hex,
  root: hex,
  parent: hex,
  excerpt: z.string().max(720),
  parent_excerpt: z.string().max(720),
});
const receipt = z.object({
  id: hex,
  at: instant,
  sats: z
    .int()
    .positive()
    .max(Math.floor(Number.MAX_SAFE_INTEGER / 1000)),
  target: z.enum(["profile", "work", "unknown"]),
  target_id: z.union([hex, z.literal("")]),
  public_sender: hex.optional(),
});
function evidence<T extends z.ZodType>(item: T) {
  return z.union([
    z.object({
      status: z.enum(["covered", "observed"]),
      count: z.int().nonnegative(),
      items: z.array(item).max(1000),
    }),
    z.object({
      status: z.enum(["pending", "limited"]),
      count: z.null(),
      items: z.tuple([]),
    }),
  ]);
}
const weeklySchema = z.object({
  pubkey: hex,
  start: instant,
  end: instant,
  revision: hex,
  coverage_start: instant,
  support_public_attribution: z.boolean().optional(),
  conversations: evidence(reply),
  support: evidence(receipt),
});

export function parseWeeklyEvidence(
  body: unknown,
  pubkey: string,
  window: ReviewWindow
) {
  const parsed = weeklySchema.safeParse(body);
  if (!parsed.success) return null;
  const data = parsed.data;
  if (
    data.pubkey !== pubkey ||
    data.start !== window.start ||
    data.end !== window.end
  )
    return null;
  for (const { status, count, items } of [data.conversations, data.support]) {
    if (count === null) continue;
    if (
      (status === "covered" && data.coverage_start > window.start) ||
      (status === "observed" && count === 0) ||
      count !== items.length
    )
      return null;
    const ids = new Set(items.map((item) => item.id));
    if (
      ids.size !== count ||
      items.some((item) => item.at < window.start || item.at >= window.end)
    )
      return null;
  }
  return {
    ...data,
    provenance: readWeeklyProvenance(
      body,
      data.conversations.status,
      data.support.status
    ),
  };
}

export async function readWeeklyEvidence(
  pubkey: string,
  window: ReviewWindow,
  timeoutMs: number
) {
  const params = new URLSearchParams({
    start: String(window.start),
    end: String(window.end),
  });
  const response = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/weekly?${params}`,
    { timeoutMs }
  );
  return {
    status: response?.status,
    evidence:
      response?.status === 200
        ? parseWeeklyEvidence(response.body, pubkey, window)
        : null,
  };
}
