import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.int().nonnegative();
const timeline = z.object({
  id: hex,
  pubkey: hex,
  start: count,
  end: count,
  outside_retention: z.boolean(),
  limited: z.boolean(),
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
  end: number
) {
  if (!eventId || !hex.safeParse(eventId).success) return null;
  const query = new URLSearchParams({ start: String(start), end: String(end) });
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
    parsed.end === end
    ? parsed
    : null;
}

export type ShareTimelineView = NonNullable<
  Awaited<ReturnType<typeof loadShareTimeline>>
>;
