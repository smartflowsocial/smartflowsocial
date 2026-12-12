import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import { buildContentPreview, type ContentPreview } from "./content-preview";
import { readContentPreviews } from "./content-preview.server";
import { listRecentReuses } from "./data/content-catalog.server";

const eventId = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.int().nonnegative();
const tag = z.string().min(1).max(64);
const candidateResponse = z.object({
  pubkey: eventId,
  items: z
    .array(
      z.object({
        event_id: eventId,
        created_at: count.max(253402300799),
        performance_percentile: z.number().min(0).max(100),
        reply_count: count,
        zap_msats: count,
      })
    )
    .max(8),
});
const authorTopics = z.object({
  pubkey: eventId,
  items: z.array(z.object({ hashtag: tag })).max(12),
});
const emergingTopics = z.object({
  items: z
    .array(z.object({ hashtag: tag, status: z.literal("emerging") }))
    .max(50),
});
const topicHistory = z.object({
  hashtag: tag,
  series: z.array(z.object({ day: z.iso.date(), authors: count })).max(91),
});

async function read<T>(path: string, schema: z.ZodType<T>) {
  const response = await nostrmashRequest(path, { timeoutMs: 1500 });
  return schema.safeParse(response?.status === 200 ? response.body : null).data;
}

export async function loadContentIdeas(
  userId: string,
  pubkey: string,
  now = new Date()
) {
  const result = await read(
    `/api/v1/authors/${pubkey}/analytics/recycle-candidates?window=30d&min_age=7d&limit=8`,
    candidateResponse
  );
  if (result?.pubkey !== pubkey) return null;
  const ids = result.items.map((note) => note.event_id);
  const emptyPreviews: Record<string, ContentPreview> = {};
  const [reuses, previews] = await Promise.all([
    listRecentReuses(userId, ids),
    ids.length ? readContentPreviews(pubkey, ids) : emptyPreviews,
  ]);
  const last = new Map(
    reuses.map(({ eventId, publishedAt }) => [
      eventId,
      publishedAt.toISOString(),
    ])
  );
  return result.items.map((note) => ({
    ...note,
    preview: previews[note.event_id] ?? buildContentPreview(1, ""),
    ageDays: Math.max(
      0,
      Math.floor((+now - note.created_at * 1000) / 86_400_000)
    ),
    lastReusedAt: last.get(note.event_id) ?? null,
  }));
}

export async function loadRisingContentTopics(
  pubkey: string,
  now = new Date()
) {
  const [used, emerging] = await Promise.all([
    read(
      `/api/v1/authors/${pubkey}/analytics/topics?window=30d&limit=12`,
      authorTopics
    ),
    read("/api/v1/hashtags/emerging", emergingTopics),
  ]);
  if (used?.pubkey !== pubkey || !emerging) return null;
  const familiar = new Set(
    used.items.map(({ hashtag }) => hashtag.toLowerCase())
  );
  const common = [
    ...new Set(emerging.items.map(({ hashtag }) => hashtag.toLowerCase())),
  ]
    .filter((hashtag) => familiar.has(hashtag))
    .slice(0, 3);
  const start = new Date(+now - 7 * 86_400_000).toISOString().slice(0, 10);
  const end = now.toISOString().slice(0, 10);
  const topics = await Promise.all(
    common.map(async (hashtag) => {
      const history = await read(
        `/api/v1/hashtags/${encodeURIComponent(hashtag)}/history`,
        topicHistory
      );
      if (history?.hashtag !== hashtag) return null;
      const latest = history.series
        .filter(({ day }) => day >= start && day < end)
        .sort((a, b) => b.day.localeCompare(a.day))[0];
      return latest && latest.authors >= 5 ? { hashtag, ...latest } : null;
    })
  );
  return topics.filter((topic) => topic !== null);
}
