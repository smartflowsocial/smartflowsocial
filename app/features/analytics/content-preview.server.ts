import { createHash } from "node:crypto";

import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { env } from "~/lib/env.server";
import { getOrSetJson } from "~/lib/redis-cache.server";

import { buildContentPreview, type ContentPreview } from "./content-preview";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const event = z.object({
  id: hex,
  pubkey: hex,
  kind: z.union([z.literal(1), z.literal(30023)]),
  content: z.string().max(200_000),
  tags: z.array(z.array(z.string())).max(2000),
});
const batch = z.object({ events: z.array(z.unknown()).max(32) });

function thumbnailOrigin() {
  try {
    const configured = new URL(env.BLOSSOM_SFS_API_URL ?? "");
    return configured.protocol === "https:" ? configured.origin : null;
  } catch {
    return null;
  }
}

export async function readContentPreviews(
  pubkey: string,
  ids: string[]
): Promise<Record<string, ContentPreview>> {
  const selected = [...new Set(ids.filter((id) => hex.safeParse(id).success))]
    .slice(0, 31)
    .sort();
  if (!selected.length) return {};
  const accepted = new Set(selected);
  const key = createHash("sha256").update(selected.join(",")).digest("hex");
  const origin = thumbnailOrigin();
  try {
    return await getOrSetJson<Record<string, ContentPreview>>({
      cache: "analytics-content-previews",
      key: `analytics:content-preview:v1:${pubkey}:${key}:${origin ?? "none"}`,
      ttlSeconds: 180,
      negativeTtlSeconds: 30,
      shouldNegativeCache: (result) => Object.keys(result).length === 0,
      compute: async () => {
        const response = await nostrmashRequest("/api/v1/events/batch", {
          method: "POST",
          body: JSON.stringify({ ids: selected }),
          timeoutMs: 1200,
        });
        const result = batch.safeParse(
          response?.status === 200 ? response.body : null
        ).data;
        if (!result) return {};
        const previews: Record<string, ContentPreview> = {};
        for (const value of result.events) {
          const row = event.safeParse(value).data;
          if (row?.pubkey !== pubkey || !accepted.has(row.id)) continue;
          previews[row.id] = buildContentPreview(
            row.kind,
            row.content,
            row.tags,
            origin
          );
        }
        return previews;
      },
    });
  } catch {
    return {};
  }
}
