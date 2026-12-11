import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

const count = z.int().nonnegative();
const bucket = z.object({ hour_of_day: z.int().min(0).max(23) });
const topicsResponse = z.object({
  pubkey: z.string(),
  items: z.array(z.object({ hashtag: z.string(), usage_count: count })),
});
const volumeResponse = z.object({
  pubkey: z.string(),
  by_hour: z.array(bucket.extend({ note_count: count })),
});
const receivedResponse = z.object({
  pubkey: z.string(),
  by_hour: z.array(bucket.extend({ engagement_received: count })),
});
const cohortResponse = z.object({
  pubkey: z.string(),
  group_key: z.string(),
  note_count: count,
  engagement: z.object({
    reply_count: count,
    reaction_count: count,
    repost_count: count,
    zap_count: count,
  }),
  top_notes: z.array(
    z.object({
      event_id: z.string().regex(/^[0-9a-f]{64}$/),
      content: z.string(),
    })
  ),
});

export async function loadContentPatterns(
  pubkey: string,
  search: URLSearchParams
) {
  const window = search.get("window") === "30d" ? "30d" : "7d";
  const topic =
    search.get("topic")?.trim().replace(/^#/, "").toLowerCase().slice(0, 60) ??
    "";
  const base = `/api/v1/authors/${pubkey}/analytics`;
  const read = async <T>(tail: string, schema: z.ZodType<T>) => {
    const response = await nostrmashRequest(`${base}/${tail}`, {
      timeoutMs: 1800,
    });
    const parsed = schema.safeParse(
      response?.status === 200 ? response.body : null
    );
    return parsed.success ? parsed.data : null;
  };
  const [topics, posted, received, group] = await Promise.all([
    read(`topics?window=${window}&limit=12`, topicsResponse),
    read(`posting-patterns?window=${window}`, volumeResponse),
    read(`activity-windows?window=${window}`, receivedResponse),
    topic
      ? read(
          `grouped-notes?window=${window}&group_by=hashtag&group_key=${encodeURIComponent(topic)}`,
          cohortResponse
        )
      : null,
  ]);
  return {
    window,
    topic,
    topics: topics?.pubkey === pubkey ? topics.items : null,
    posted:
      posted?.pubkey === pubkey
        ? posted.by_hour.sort((a, b) => a.hour_of_day - b.hour_of_day)
        : null,
    received:
      received?.pubkey === pubkey
        ? received.by_hour.sort((a, b) => a.hour_of_day - b.hour_of_day)
        : null,
    group: group?.pubkey === pubkey && group.group_key === topic ? group : null,
  };
}

export type ContentPatternsView = Awaited<
  ReturnType<typeof loadContentPatterns>
>;
