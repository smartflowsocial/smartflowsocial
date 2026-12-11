import { createHash } from "node:crypto";

import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { asRecord } from "~/features/nostrmash/parse";
import { resolveDeploymentMode } from "~/lib/deployment-mode";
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

function thumbnailOrigins() {
  const origins: string[] = [];
  const deployment = resolveDeploymentMode(process.env);
  if (deployment.ok && deployment.mode === "hosted") {
    origins.push("https://blossom.smartflow.social");
  }
  try {
    const configured = new URL(env.BLOSSOM_SFS_API_URL ?? "");
    if (
      configured.protocol === "https:" &&
      !origins.includes(configured.origin)
    ) {
      origins.push(configured.origin);
    }
  } catch {
    // The operator may leave the optional media origin unset.
  }
  return origins;
}

export async function readContentPreviews(
  pubkey: string,
  ids: string[],
  selectedNote = false
): Promise<Record<string, ContentPreview>> {
  const selected = [...new Set(ids.filter((id) => hex.safeParse(id).success))]
    .slice(0, 31)
    .sort();
  const first = selected[0];
  if (!first) return {};
  const accepted = new Set(selected);
  const key = createHash("sha256").update(selected.join(",")).digest("hex");
  const origins = thumbnailOrigins();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const timeoutMs = selectedNote ? 1200 : 800;
  try {
    const enrich = getOrSetJson<Record<string, ContentPreview>>({
      cache: "analytics-content-previews",
      key: `analytics:content-preview:v2:${pubkey}:${key}:${origins.join(",")}`,
      ttlSeconds: 180,
      negativeTtlSeconds: 30,
      shouldNegativeCache: (result) => Object.keys(result).length === 0,
      compute: async () => {
        const response = selectedNote
          ? await nostrmashRequest(`/api/v1/events/${first}`, {
              timeoutMs,
            })
          : await nostrmashRequest("/api/v1/events/batch", {
              method: "POST",
              body: JSON.stringify({ ids: selected }),
              timeoutMs,
            });
        if (response?.status !== 200) return {};
        const events = selectedNote
          ? [asRecord(response.body)?.["event"]]
          : (batch.safeParse(response.body).data?.events ?? []);
        const previews: Record<string, ContentPreview> = {};
        for (const value of events) {
          const row = event.safeParse(value).data;
          if (row?.pubkey !== pubkey || !accepted.has(row.id)) continue;
          previews[row.id] = buildContentPreview(
            row.kind,
            row.content,
            row.tags,
            origins
          );
        }
        return previews;
      },
    });
    const fallback = new Promise<Record<string, ContentPreview>>((resolve) => {
      deadline = setTimeout(() => resolve({}), timeoutMs + 150);
      deadline.unref();
    });
    return await Promise.race([enrich, fallback]);
  } catch {
    return {};
  } finally {
    clearTimeout(deadline);
  }
}
