import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import { analyticsRange } from "./analytics-range.server";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const time = z.int().positive().max(253402300799);
const page = z.object({
  pubkey: hex,
  next_cursor: z.string().max(1024).optional(),
});
const received = page.extend({
  notifications: z
    .array(
      z.object({
        type: z.string(),
        event_id: z.union([hex, z.literal("")]),
        actor_pubkey: hex,
        created_at: time,
      })
    )
    .max(60),
});
const authored = page.extend({
  items: z
    .array(
      z.object({
        id: hex,
        pubkey: hex,
        content: z.string(),
        created_at: time,
      })
    )
    .max(60),
});

export async function loadConversationActivity(
  pubkey: string,
  timezone: string | null,
  params: URLSearchParams
) {
  const range = analyticsRange(timezone, params);
  const mode = params.get("mode") === "authored" ? "authored" : "received";
  const cursor = params.get("cursor")?.slice(0, 1024) ?? "";
  const query = new URLSearchParams({ limit: "60" });
  if (cursor) query.set("cursor", cursor);
  const path =
    mode === "authored"
      ? `/api/v1/authors/${pubkey}/replies`
      : `/api/v1/users/${pubkey}/notifications`;
  const response = await nostrmashRequest(`${path}?${query}`, {
    timeoutMs: 1800,
  });
  const body = response?.status === 200 ? response.body : null;
  const incoming = mode === "received" ? received.safeParse(body).data : null;
  const outgoing = mode === "authored" ? authored.safeParse(body).data : null;
  const result = incoming ?? outgoing;
  const unavailable = result?.pubkey !== pubkey;
  const entries =
    incoming?.notifications.map((item) => ({
      id: item.event_id,
      at: item.created_at,
      type: item.type,
      actor: item.actor_pubkey,
      excerpt: "",
    })) ??
    outgoing?.items.map((item) => ({
      id: item.id,
      at: item.created_at,
      type: "authored",
      actor: item.pubkey,
      excerpt: item.content.slice(0, 280),
    })) ??
    [];
  const unique = new Map<string, (typeof entries)[number]>();
  if (!unavailable) {
    for (const event of entries) {
      if (event.at * 1000 < +range.start || event.at * 1000 >= +range.end)
        continue;
      if (!event.id || !["authored", "mention", "quote"].includes(event.type))
        continue;
      if (mode === "authored" && event.actor !== pubkey) continue;
      if (!unique.has(event.id) || event.type === "quote")
        unique.set(event.id, event);
    }
  }
  return {
    range,
    mode,
    cursor,
    unavailable,
    items: [...unique.values()],
    next:
      !unavailable && entries.every((entry) => entry.at * 1000 >= +range.start)
        ? (result.next_cursor ?? null)
        : null,
  };
}
