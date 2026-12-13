import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import type { ShareWindow } from "./share-window";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.int().nonnegative();
const shareFollowSequence = z.object({
  share: hex,
  status: z.enum([
    "covered",
    "expired",
    "pending",
    "overlap",
    "unconfirmed",
    "limited",
    "suppressed",
    "ordering_unconfirmed",
    "split_withheld",
  ]),
  eligible: count.max(256).nullable(),
  followed_after: count.max(256).nullable(),
});
export type ShareFollowSequence = z.infer<typeof shareFollowSequence>;

function readShareFollowSequence(value: unknown, selected: string) {
  const data = shareFollowSequence.safeParse(value).data;
  if (!data || data.share !== selected) return null;
  const { status, eligible, followed_after: followed } = data;
  if (status === "covered" && eligible !== null && followed !== null) {
    const remaining = eligible - followed;
    return (followed === 0 || followed >= 5) &&
      (remaining === 0 || remaining >= 5)
      ? data
      : null;
  }
  if (status === "split_withheld") {
    return eligible !== null && eligible >= 5 && followed === null
      ? data
      : null;
  }
  return status !== "covered" && eligible === null && followed === null
    ? data
    : null;
}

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
  follow_sequence: z.unknown().optional(),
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
  comparison?: string | null,
  follow?: string | null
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
  const followShare = hours === 24 ? hex.safeParse(follow).data : undefined;
  if (followShare) query.set("follow", followShare);
  const response = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/shares/${eventId}?${query}`,
    { timeoutMs: 5300 }
  );
  const parsed = timeline.safeParse(
    response?.status === 200 ? response.body : null
  ).data;
  if (
    !parsed ||
    parsed.pubkey !== pubkey ||
    parsed.id !== eventId ||
    parsed.start !== start ||
    parsed.end !== end ||
    (parsed.hours ?? 24) !== hours ||
    (parsed.baseline && parsed.baseline.share !== comparison)
  ) {
    return null;
  }
  const { follow_sequence, ...result } = parsed;
  return {
    ...result,
    followSequence:
      followShare && result.items.some((item) => item.id === followShare)
        ? readShareFollowSequence(follow_sequence, followShare)
        : null,
  };
}

export type ShareTimelineView = NonNullable<
  Awaited<ReturnType<typeof loadShareTimeline>>
>;

const quoteParticipation = z.object({
  pubkey: hex,
  original: hex,
  quote: hex,
  status: z.enum([
    "covered",
    "expired",
    "pending",
    "unconfirmed",
    "limited",
    "suppressed",
    "split_withheld",
  ]),
  eligible: count.max(256).nullable(),
  engaged_again: count.max(256).nullable(),
});

export async function loadQuoteParticipation(
  pubkey: string,
  original: string | null,
  quote: string | null
) {
  if (
    !original ||
    !quote ||
    !hex.safeParse(original).success ||
    !hex.safeParse(quote).success
  )
    return null;
  const response = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/shares/${original}/participation/${quote}`,
    { timeoutMs: 5300 }
  );
  const data = quoteParticipation.safeParse(
    response?.status === 200 ? response.body : null
  ).data;
  if (
    data?.pubkey !== pubkey ||
    data.original !== original ||
    data.quote !== quote
  )
    return null;
  if (
    data.status === "covered" &&
    data.eligible !== null &&
    data.engaged_again !== null
  ) {
    const remaining = data.eligible - data.engaged_again;
    return remaining >= 0 &&
      (remaining === 0 || remaining >= 5) &&
      (data.engaged_again === 0 || data.engaged_again >= 5)
      ? data
      : null;
  }
  if (
    data.status === "split_withheld" &&
    (data.eligible ?? 0) >= 5 &&
    data.engaged_again === null
  )
    return data;
  return data.status !== "covered" &&
    data.status !== "split_withheld" &&
    data.eligible === null &&
    data.engaged_again === null
    ? data
    : null;
}

export type QuoteParticipationView = Awaited<
  ReturnType<typeof loadQuoteParticipation>
>;
