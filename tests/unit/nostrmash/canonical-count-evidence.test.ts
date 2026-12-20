import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createNostrMashAnalyticsClient,
  readCanonicalIndexBatch,
} from "~/features/nostrmash/api.server";
import { parseCounts } from "~/features/nostrmash/parse";

const indexed = "a".repeat(64);
const missing = "b".repeat(64);
const unknown = "c".repeat(64);
const measuredAt = "2026-12-20T12:00:00Z";
const indexedAt = "2026-12-20T11:00:00Z";
const zero = {
  reaction_count: 0,
  reply_count: 0,
  repost_count: 0,
  zap_count: 0,
  zap_msats: 0,
  quote_count: 0,
};
const known = {
  event_id: indexed,
  status: "available",
  counts: zero,
  first_indexed_at: indexedAt,
};

afterEach(() => vi.unstubAllGlobals());

function serveBatch(items: unknown[], flags?: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        measurement: {
          source: "nostrmash",
          dictionary_version: "1",
          projection_version: "note-counts-v1",
        },
        measured_at: measuredAt,
        items,
        ...flags,
      })
    )
  );
}

describe("NostrMash canonical evidence", () => {
  it("keeps measured zero, explicit index absence and malformed or omitted rows distinct", async () => {
    serveBatch([
      known,
      { event_id: missing, status: "missing" },
      { event_id: unknown, status: "missing", counts: zero },
    ]);
    const result = await readCanonicalIndexBatch([
      indexed,
      missing,
      unknown,
      "d".repeat(64),
    ]);
    expect(result.get(indexed)).toMatchObject({
      counts: { reactionCount: 0, zapMsats: 0n },
    });
    expect(result.get(missing)).toBeNull();
    expect(result.has(unknown)).toBe(false);
    expect(result.has("d".repeat(64))).toBe(false);
  });

  it("discards duplicate index evidence regardless of whether the other row is valid", async () => {
    serveBatch([known, { event_id: indexed, status: "missing" }]);
    expect((await readCanonicalIndexBatch([indexed])).has(indexed)).toBe(false);
  });

  it("withholds incomplete counts, conflicting timestamps and unsafe millisatoshi values", async () => {
    serveBatch([
      { ...known, counts: { ...zero, quote_count: undefined } },
      { ...known, event_id: missing, first_indexed_at: "2026-12-20T13:00:00Z" },
      {
        ...known,
        event_id: unknown,
        counts: { ...zero, zap_msats: Number.MAX_SAFE_INTEGER + 1 },
      },
    ]);
    expect(await readCanonicalIndexBatch([indexed, missing, unknown])).toEqual(
      new Map()
    );
  });

  it.each([{ partial: true }, { degraded: true }, { degraded: "false" }])(
    "withholds a batch carrying degraded or incomplete evidence %j",
    async (flags) => {
      serveBatch([known, { event_id: missing, status: "missing" }], flags);
      expect(await readCanonicalIndexBatch([indexed, missing])).toEqual(
        new Map()
      );
    }
  );

  it.each([undefined, null, "0", 0.1, -1, Number.MAX_SAFE_INTEGER + 1])(
    "withholds a malformed reaction count %s",
    (value) => {
      expect(parseCounts({ ...zero, reaction_count: value })).toBeNull();
    }
  );

  it.each([true, "false", null])(
    "withholds a note summary with partial marker %s",
    async (partial) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          Response.json({
            event: { id: indexed },
            counts: zero,
            partial,
          })
        )
      );
      await expect(
        createNostrMashAnalyticsClient().readNoteSummary(indexed)
      ).resolves.toEqual({
        lookup: { status: "present" },
        counts: null,
      });
    }
  );
});
