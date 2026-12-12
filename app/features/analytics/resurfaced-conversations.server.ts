import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import { retainedAnalyticsRange } from "./analytics-range.server";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const time = z.int().positive().max(253402300799);
const count = z.int().nonnegative();
const response = z.object({
  pubkey: hex,
  start: time,
  end: time,
  captured_at: z.iso.datetime({ offset: true }),
  status: z.enum(["observed", "unavailable"]),
  scanned: count.max(200),
  truncated: z.boolean(),
  works: z
    .array(
      z.object({
        id: hex,
        at: time,
        kind: z.union([z.literal(1), z.literal(30023)]),
        excerpt: z.string().max(440),
        replies: count,
        quotes: count,
        events: count.positive(),
        accounts: count.positive(),
        samples: z
          .array(
            z.object({
              id: hex,
              at: time,
              excerpt: z.string().max(440),
              reply: z.boolean(),
              quote: z.boolean(),
            })
          )
          .min(1)
          .max(6),
      })
    )
    .max(6),
});

export async function loadResurfacedConversations(
  pubkey: string,
  timezone: string | null,
  params: URLSearchParams,
  now = new Date()
) {
  const { range, oldest, latest, outsideRetention } = retainedAnalyticsRange(
    timezone,
    params,
    now
  );
  if (outsideRetention) return { range, oldest, latest, source: null };
  const start = range.start.getTime() / 1000;
  const end = range.end.getTime() / 1000;
  const result = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/resurfaced-conversations?start=${start}&end=${end}`,
    { timeoutMs: 2000 }
  );
  const source = response.safeParse(
    result?.status === 200 ? result.body : null
  ).data;
  const valid =
    source?.pubkey === pubkey &&
    source.start === start &&
    source.end === end &&
    source.works.length <= source.scanned &&
    (source.status === "observed" || source.works.length === 0) &&
    new Set(source.works.map((work) => work.id)).size === source.works.length &&
    source.works.every(
      (work) =>
        work.at >= start - 90 * 86400 &&
        work.at < start &&
        work.accounts <= work.events &&
        work.events >= Math.max(work.replies, work.quotes) &&
        work.events <= work.replies + work.quotes &&
        work.samples.length <= work.events &&
        new Set(work.samples.map((item) => item.id)).size ===
          work.samples.length &&
        work.samples.filter((item) => item.reply).length <= work.replies &&
        work.samples.filter((item) => item.quote).length <= work.quotes &&
        work.samples.every(
          (item) =>
            item.at >= start && item.at < end && (item.reply || item.quote)
        )
    );
  return { range, oldest, latest, source: valid ? source : null };
}

export type ResurfacedConversationsView = Awaited<
  ReturnType<typeof loadResurfacedConversations>
>;
