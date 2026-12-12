import { parse as parseThread } from "nostr-tools/nip10";
import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import { analyticsRange } from "./analytics-range.server";
import { buildContentPreview } from "./content-preview";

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

const eventBatch = z.object({ events: z.array(z.unknown()).max(30) });
const event = z.object({
  id: hex,
  pubkey: hex,
  kind: z.literal(1),
  content: z.string().max(200_000),
  tags: z.array(z.array(z.string())).max(2000),
});

interface ActivityEntry {
  id: string;
  at: number;
  type: string;
  actor: string;
  excerpt: string;
}

async function linkConversationBranches(entries: ActivityEntry[]) {
  const enrich = async (group: ActivityEntry[]) => {
    if (!group.length) return [];
    const response = await nostrmashRequest("/api/v1/events/batch", {
      method: "POST",
      body: JSON.stringify({ ids: group.map(({ id }) => id) }),
      timeoutMs: 1200,
    });
    const rows = eventBatch.safeParse(
      response?.status === 200 ? response.body : null
    ).data;
    const indexed = new Map(
      (rows?.events ?? []).flatMap((item) => {
        const note = event.safeParse(item).data;
        return note ? [[note.id, note] as const] : [];
      })
    );
    return group.map((entry) => {
      const note = indexed.get(entry.id);
      if (note?.pubkey !== entry.actor)
        return { ...entry, root: null, parent: null };
      const thread = parseThread(note);
      const quoted = note.tags.find(([name]) => name === "q");
      const parent = hex.safeParse(thread.reply?.id).data ?? null;
      const root =
        entry.type === "quote"
          ? (hex.safeParse(quoted?.[1]).data ?? null)
          : (hex.safeParse(thread.root?.id).data ?? parent);
      const preview = buildContentPreview(note.kind, note.content, note.tags);
      return {
        ...entry,
        root: root === note.id ? null : root,
        parent: parent === note.id ? null : parent,
        excerpt: preview.warning
          ? "Content warning"
          : preview.caption || preview.label,
      };
    });
  };
  const [first, second] = await Promise.all([
    enrich(entries.slice(0, 30)),
    enrich(entries.slice(30)),
  ]);
  return [...first, ...second];
}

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
    items: await linkConversationBranches([...unique.values()]),
    next:
      !unavailable && entries.every((entry) => entry.at * 1000 >= +range.start)
        ? (result.next_cursor ?? null)
        : null,
  };
}
