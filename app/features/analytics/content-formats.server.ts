import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import { buildContentPreview } from "./content-preview";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const instant = z.int().positive().max(253402300799);
const time = z.iso.datetime({ offset: true });
const relay = z
  .string()
  .regex(/^wss?:\/\/[^\s]+$/)
  .max(512);
const tally = z.object({
  event_id: hex,
  author: hex,
  question: z.string().max(4000),
  created_at: instant,
  ends_at: instant.optional(),
  multiple: z.boolean(),
  status: z.enum(["observed", "unavailable", "limited"]),
  voters: z.int().min(0).max(10_000).nullable(),
  options: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        label: z.string().max(1024),
        votes: z.int().min(0).max(10_000),
      })
    )
    .max(24)
    .nullable(),
  scope_relays: z.array(relay).max(32).nullable(),
  measured_at: time,
});

const pollEntry = z.object({
  id: hex,
  pubkey: hex,
  kind: z.literal(1068),
  created_at: instant,
  content: z.string().max(100_000),
  tags: z.array(z.array(z.string())).max(2000),
});
const pollPage = z.object({
  events: z.array(z.unknown()).max(24),
  next_cursor: z.string().max(1024).optional(),
});

export async function loadAnalyticsPolls(
  pubkey: string,
  search: URLSearchParams
) {
  const parsed = hex.safeParse(search.get("poll"));
  const id = parsed.data;
  const cursor = search.get("cursor")?.slice(0, 1024) ?? "";
  const query = new URLSearchParams({ kind: "1068", limit: "24" });
  if (cursor) query.set("cursor", cursor);
  const [catalog, report] = await Promise.all([
    nostrmashRequest(`/api/v1/authors/${pubkey}/events?${query}`, {
      timeoutMs: 1800,
    }),
    id
      ? nostrmashRequest(`/api/v1/events/${id}/analytics/poll`, {
          timeoutMs: 2800,
        })
      : null,
  ]);
  const page = pollPage.safeParse(
    catalog?.status === 200 ? catalog.body : null
  ).data;
  const items = (page?.events ?? []).flatMap((raw) => {
    const entry = pollEntry.safeParse(raw).data;
    if (entry?.pubkey !== pubkey) return [];
    const preview = buildContentPreview(entry.kind, entry.content, entry.tags);
    return [
      {
        id: entry.id,
        at: entry.created_at,
        question: preview.warning
          ? "Content warning"
          : preview.caption || "Poll",
      },
    ];
  });
  const detail = tally.safeParse(
    report?.status === 200 ? report.body : null
  ).data;
  const consistent =
    detail?.status !== "observed" ||
    (detail.voters !== null &&
      detail.options !== null &&
      detail.options.length >= 2 &&
      Boolean(detail.scope_relays?.length) &&
      new Set(detail.options.map((option) => option.id)).size ===
        detail.options.length &&
      detail.options.every((option) => option.votes <= (detail.voters ?? -1)) &&
      (detail.multiple ||
        detail.options.reduce((total, option) => total + option.votes, 0) ===
          detail.voters));
  return {
    items,
    cursor,
    next: page?.next_cursor ?? null,
    unavailable: !page,
    selection: id ?? null,
    result:
      consistent && detail?.author === pubkey && detail.event_id === id
        ? detail
        : null,
  };
}

const publicBookmarks = z.object({
  event_id: hex,
  count: z.int().nonnegative(),
  measured_at: time,
  projected_at: time.nullable(),
  measurement: z.object({
    source: z.literal("nostrmash"),
    dictionary_version: z.literal("1"),
    projection_version: z.literal("public-bookmarks-v1"),
  }),
});

export async function readAnalyticsPublicBookmarks(id: string) {
  if (!hex.safeParse(id).success) return null;
  const response = await nostrmashRequest(
    `/api/v1/events/${id}/analytics/bookmarks`,
    { timeoutMs: 1600 }
  );
  const result = publicBookmarks.safeParse(
    response?.status === 200 ? response.body : null
  ).data;
  return result?.event_id === id ? result : null;
}
