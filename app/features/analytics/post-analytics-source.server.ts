import { eventRecord, isUsableCachePayload } from "~/features/cache/payload";
import { connectToPrimalCache } from "~/features/cache/primalCache.server";
import { createNostrMashAnalyticsClient } from "~/features/nostrmash/api.server";
import { asRecord, hex64, parseCounts } from "~/features/nostrmash/parse";

import type { PostAnalyticsSource } from "./sweep";

async function readThreadCounts(eventId: string) {
  try {
    const params = { event_id: eventId };
    const messages = await connectToPrimalCache("thread_view", params);
    if (!isUsableCachePayload("thread_view", params, messages)) return null;

    for (const message of messages) {
      const event = eventRecord(message);
      if (
        event?.["kind"] !== 10000100 ||
        typeof event["content"] !== "string"
      ) {
        continue;
      }
      let stats: Record<string, unknown> | null;
      try {
        stats = asRecord(JSON.parse(event["content"]));
      } catch {
        continue;
      }
      if (!stats || hex64(stats["event_id"]) !== eventId) continue;
      const sats = stats["satszapped"];
      const counts = parseCounts({
        reaction_count: stats["likes"],
        reply_count: stats["replies"],
        repost_count: stats["reposts"],
        zap_count: stats["zaps"],
        zap_msats: typeof sats === "number" ? sats * 1000 : null,
      });
      if (counts) return counts;
    }
  } catch {
    // The thread reader already logs transport failures.
  }
  return null;
}

export function createPostAnalyticsSource(
  options?: Parameters<typeof createNostrMashAnalyticsClient>[0]
): PostAnalyticsSource {
  const native = createNostrMashAnalyticsClient(options);
  return {
    listAuthorPage: native.listAuthorPage,
    async readSnapshot(eventId) {
      const lookup = await native.lookupEvent(eventId);
      const nativeCounts =
        lookup.status === "present" ? await native.readCounts(eventId) : null;
      const counts = nativeCounts ?? (await readThreadCounts(eventId));
      if (counts) return { status: "counts", counts };
      return {
        status: lookup.status === "missing" ? "missing" : "unavailable",
      };
    },
  };
}
