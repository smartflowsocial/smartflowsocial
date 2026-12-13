import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import type { ShareWindow } from "./share-window";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.int().nonnegative();
const timeline = z.object({
  id: hex,
  pubkey: hex,
  start: count,
  end: count,
  outside_retention: z.boolean(),
  limited: z.boolean(),
  hours: z.union([z.literal(1), z.literal(6), z.literal(24)]).optional(),
  baseline: z
    .object({
      share: hex,
      sample: count,
      median: z.number().nonnegative().nullable(),
      upper: z.number().nonnegative().nullable(),
    })
    .nullish(),
  items: z
    .array(
      z.object({
        id: hex,
        pubkey: hex,
        kind: z.enum(["quote", "repost"]),
        created_at: count,
        overlap: z.boolean(),
        full_window: z.boolean(),
        replies: count,
        reactions: count,
        reposts: count,
        zaps: count,
        interactions: count.nullable(),
        accounts: count.nullable(),
        followers: count.nullable(),
      })
    )
    .max(20),
});

export async function loadShareTimeline(
  pubkey: string,
  eventId: string | null,
  start: number,
  end: number,
  hours: ShareWindow = 24,
  comparison?: string | null
) {
  if (!eventId || !hex.safeParse(eventId).success) return null;
  const query = new URLSearchParams({
    start: String(start),
    end: String(end),
    hours: String(hours),
  });
  if (hours === 24 && comparison && hex.safeParse(comparison).success) {
    query.set("compare", comparison);
  }
  const response = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/shares/${eventId}?${query}`,
    { timeoutMs: 5300 }
  );
  const parsed = timeline.safeParse(
    response?.status === 200 ? response.body : null
  ).data;
  return parsed?.pubkey === pubkey &&
    parsed.id === eventId &&
    parsed.start === start &&
    parsed.end === end &&
    (parsed.hours ?? 24) === hours &&
    (!parsed.baseline || parsed.baseline.share === comparison)
    ? parsed
    : null;
}

export type ShareTimelineView = NonNullable<
  Awaited<ReturnType<typeof loadShareTimeline>>
>;
