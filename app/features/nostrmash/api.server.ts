import { setDefaultResultOrder } from "node:dns";

import { z } from "zod";

import { env } from "~/lib/env.server";
import { logWarning } from "~/lib/error-logger.server";

// Prefer IPv4. A published AAAA record that does not connect makes undici
// abort the author-page read, and the analytics catalog stays empty.
setDefaultResultOrder("ipv4first");

import type { components, paths } from "./native-contract.generated";
import {
  asRecord,
  canonicalNoteCountsSchema,
  parseAuthorPage,
  parseCounts,
  parseEventLookup,
  type AuthorPage,
  type AuthorStream,
  type EventCountsSnapshot,
  type EventLookup,
} from "./parse";

const ANALYTICS_TIMEOUT_MS = 8_000;
const READ_TIMEOUT_MS = 2_000;
const MAX_BODY_CHARS = 2_000_000;
const PAGE_LIMIT = 100;
export const NOTE_COUNT_BATCH_SIZE = 20;

const batchProjection = z.object({
  source: z.literal("nostrmash"),
  dictionary_version: z.literal("1"),
  projection_version: z.literal("note-counts-v1"),
}) satisfies z.ZodType<components["schemas"]["AnalyticsMeasurement"]>;
const timestamp = z.iso.datetime({ offset: true });
const batch = z.object({
  measurement: batchProjection,
  measured_at: timestamp,
  items: z.array(z.unknown()).max(NOTE_COUNT_BATCH_SIZE),
  partial: z.literal(false).optional(),
  degraded: z.literal(false).optional(),
});
const missingBatchItem = z.object({
  event_id: z.string().regex(/^[0-9a-f]{64}$/),
  status: z.literal("missing"),
  counts: z.never().optional(),
  first_indexed_at: z.never().optional(),
});
const batchItem = z.object({
  event_id: z.string().regex(/^[0-9a-f]{64}$/),
  status: z.literal("available"),
  first_indexed_at: timestamp,
  counts: canonicalNoteCountsSchema,
});

export async function readCanonicalIndexBatch(ids: readonly string[]) {
  const requested = new Set(ids);
  const available = new Map<
    string,
    {
      counts: EventCountsSnapshot;
      firstIndexedAt: Date;
      sourceMeasuredAt: Date;
      projection: string;
    } | null
  >();
  if (!requested.size || requested.size > NOTE_COUNT_BATCH_SIZE)
    return available;
  const endpoint = "/api/v1/events/batch/counts";
  const request = {
    ids: [...requested],
  } satisfies paths[typeof endpoint]["post"]["requestBody"]["content"]["application/json"];
  const result = await nostrmashRequest(endpoint, {
    method: "POST",
    body: JSON.stringify(request),
    timeoutMs: 3000,
  });
  const payload = batch.safeParse(
    result?.status === 200 ? result.body : null
  ).data;
  if (!payload) return available;
  const sourceMeasuredAt = new Date(payload.measured_at);
  const seen = new Set<string>();
  for (const raw of payload.items) {
    const record = asRecord(raw);
    const id = record?.["event_id"];
    if (typeof id !== "string" || !requested.has(id)) continue;
    if (seen.has(id)) {
      available.delete(id);
      continue;
    }
    seen.add(id);
    if (missingBatchItem.safeParse(raw).success) {
      available.set(id, null);
      continue;
    }
    const item = batchItem.safeParse(raw).data;
    if (!item) continue;
    const firstIndexedAt = new Date(item.first_indexed_at);
    if (firstIndexedAt > sourceMeasuredAt) continue;
    available.set(id, {
      counts: item.counts,
      firstIndexedAt,
      sourceMeasuredAt,
      projection: payload.measurement.projection_version,
    });
  }
  return available;
}

export async function readCanonicalNoteCountsBatch(ids: readonly string[]) {
  const index = await readCanonicalIndexBatch(ids);
  return new Map(
    [...index].flatMap(([id, row]) => (row ? [[id, row] as const] : []))
  );
}

type AnalyticsLookup = EventLookup | { status: "unavailable" };
const deferredStatuses = [429, 503];

function analyticsLookup(
  response: { status: number; body: unknown } | null,
  eventId: string
): AnalyticsLookup {
  if (!response) return { status: "error" };
  if (deferredStatuses.includes(response.status))
    return { status: "unavailable" };
  return parseEventLookup(response.status, response.body, eventId);
}

export interface NostrMashAnalyticsClient {
  listAuthorPage(
    pubkey: string,
    stream: AuthorStream,
    cursor: string | null
  ): Promise<AuthorPage | null>;
  lookupEvent(eventId: string): Promise<AnalyticsLookup>;
  readNoteSummary(
    eventId: string,
    includeIndexTiming?: boolean
  ): Promise<{
    lookup: AnalyticsLookup;
    counts: EventCountsSnapshot | null;
    firstIndexedAt?: Date;
  }>;
  readCounts(eventId: string): Promise<EventCountsSnapshot | null>;
}

export function nostrmashBaseUrl(): string {
  const configured = env.NOSTRMASH_BASE_URL?.trim();
  const base =
    configured && configured.length > 0
      ? configured
      : "https://api.nostrmash.com";
  return base.replace(/\/+$/, "");
}

function authHeaders(serviceToken?: string): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = serviceToken ?? env.NOSTRMASH_API_TOKEN?.trim();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

export async function nostrmashRequest(
  path: string,
  init: {
    method?: string;
    body?: string;
    timeoutMs: number;
    serviceToken?: string;
    readErrorStatusOnly?: boolean;
    deferOnStatus?: readonly number[];
  }
): Promise<{ status: number; body: unknown } | null> {
  const base = nostrmashBaseUrl();
  if (!base.startsWith("http://") && !base.startsWith("https://")) return null;
  try {
    const response = await fetch(`${base}${path}`, {
      method: init.method ?? "GET",
      redirect: init.serviceToken ? "error" : "follow",
      body: init.body,
      signal: AbortSignal.timeout(init.timeoutMs),
      headers: {
        ...authHeaders(init.serviceToken),
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    if (init.readErrorStatusOnly && !response.ok) {
      await response.body?.cancel();
      return { status: response.status, body: null };
    }
    if (init.deferOnStatus?.includes(response.status)) {
      // A broken proxy error body must not discard a known backoff status.
      await response.body?.cancel().catch(() => undefined);
      return { status: response.status, body: null };
    }
    const text = await response.text();
    if (text.length > MAX_BODY_CHARS) return null;
    let body: unknown = null;
    if (text.length > 0) {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        // Preserve HTTP capability errors from a plain-text proxy or router.
        return response.ok ? null : { status: response.status, body: null };
      }
    }
    return { status: response.status, body };
  } catch {
    return null;
  }
}

function authorPath(
  pubkey: string,
  stream: AuthorStream,
  cursor: string | null,
  pageLimit: number
): string {
  const encoded = encodeURIComponent(pubkey);
  const params = new URLSearchParams({ limit: String(pageLimit) });
  if (cursor) params.set("cursor", cursor);
  const endpoint = stream === "replies" ? "replies" : "events";
  if (stream !== "replies")
    params.set("kind", stream === "longform" ? "30023" : "1");
  return `/api/v1/authors/${encoded}/${endpoint}?${params.toString()}`;
}

export function createNostrMashAnalyticsClient(options?: {
  pageLimit?: number;
  timeoutMs?: number;
}): NostrMashAnalyticsClient {
  const pageLimit = Math.min(
    100,
    Math.max(1, Math.floor(options?.pageLimit ?? PAGE_LIMIT))
  );
  const timeoutMs = options?.timeoutMs ?? ANALYTICS_TIMEOUT_MS;
  return {
    async listAuthorPage(pubkey, stream, cursor) {
      const response = await nostrmashRequest(
        authorPath(pubkey, stream, cursor, pageLimit),
        { timeoutMs }
      );
      const page =
        response?.status === 200 ? parseAuthorPage(response.body) : null;
      if (!page) {
        logWarning("NostrMash author page was not indexed", {
          status: response?.status ?? null,
          stream,
        });
      }
      return page;
    },
    async lookupEvent(eventId) {
      const response = await nostrmashRequest(
        `/api/v1/events/${encodeURIComponent(eventId)}?lookup_status=explicit`,
        { timeoutMs, deferOnStatus: deferredStatuses }
      );
      return analyticsLookup(response, eventId);
    },
    async readNoteSummary(eventId, includeIndexTiming = false) {
      const timing = includeIndexTiming ? "&include_index_timing=true" : "";
      const response = await nostrmashRequest(
        `/api/v1/notes/${encodeURIComponent(eventId)}/summary?include_activity=false&include_report_count=true${timing}&lookup_status=explicit`,
        { timeoutMs, deferOnStatus: deferredStatuses }
      );
      const body = asRecord(response?.body);
      const lookup = analyticsLookup(response, eventId);
      const partial = body?.["partial"];
      const counts =
        lookup.status === "present" &&
        (partial === undefined || partial === false)
          ? parseCounts(body?.["counts"])
          : null;
      const timestamp = body?.["first_indexed_at"];
      const indexedMs =
        typeof timestamp === "string" && /^\d{4}-\d{2}-\d{2}T/.test(timestamp)
          ? Date.parse(timestamp)
          : NaN;
      return counts && Number.isFinite(indexedMs)
        ? { lookup, counts, firstIndexedAt: new Date(indexedMs) }
        : { lookup, counts };
    },
    async readCounts(eventId) {
      const response = await nostrmashRequest(
        `/api/v1/events/${encodeURIComponent(eventId)}/counts`,
        { timeoutMs }
      );
      if (response?.status !== 200) return null;
      return parseCounts(response.body);
    },
  };
}

export async function nostrmashRead(
  path: string,
  init?: { method?: string; body?: string }
): Promise<{ status: number; body: unknown } | null> {
  return nostrmashRequest(path, {
    method: init?.method,
    body: init?.body,
    timeoutMs: READ_TIMEOUT_MS,
  });
}
