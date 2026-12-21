import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPostAnalyticsSource } from "~/features/analytics/post-analytics-source.server";
import { connectToPrimalCache } from "~/features/cache/primalCache.server";

vi.mock("~/features/cache/primalCache.server", () => ({
  connectToPrimalCache: vi.fn(),
}));
vi.mock("~/lib/env.server", () => ({
  env: { NOSTRMASH_BASE_URL: "https://nostrmash.example" },
}));
vi.mock("~/lib/error-logger.server", () => ({ logWarning: vi.fn() }));

const EVENT_ID = "a".repeat(64);
const OTHER_ID = "b".repeat(64);
const fetchMock = vi.fn<typeof fetch>();
const readThread = vi.mocked(connectToPrimalCache);
const source = createPostAnalyticsSource();

function statsFrame(id: string, counters: Record<string, number>) {
  return [
    "EVENT",
    "thread",
    {
      kind: 10000100,
      content: JSON.stringify({ event_id: id, ...counters }),
    },
  ];
}

describe("post analytics source", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the same note summary as the website without reading the raw counters", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        event: { id: EVENT_ID },
        first_indexed_at: "2026-12-12T10:00:00Z",
        counts: {
          reaction_count: 15,
          reply_count: 1,
          repost_count: 1,
          zap_count: 2,
          zap_msats: 15000,
        },
      })
    );

    await expect(source.readSnapshot(EVENT_ID)).resolves.toMatchObject({
      status: "counts",
      source: "NOSTRMASH",
      firstIndexedAt: new Date("2026-12-12T10:00:00Z"),
      counts: { reactionCount: 15, zapMsats: 15_000n },
    });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      `https://nostrmash.example/api/v1/notes/${EVENT_ID}/summary?include_activity=false&include_report_count=true&include_index_timing=true`,
      expect.any(Object)
    );
  });

  it("keeps valid batch members while a missing or partial member falls back", async () => {
    const measured = "2026-12-12T10:15:00Z";
    const indexed = "2026-12-12T10:00:00Z";
    const available = {
      event_id: EVENT_ID,
      status: "available",
      first_indexed_at: indexed,
      counts: {
        reaction_count: 0,
        reply_count: 0,
        repost_count: 0,
        zap_count: 0,
        zap_msats: 0,
        quote_count: 0,
      },
    };
    const data = {
      measurement: {
        source: "nostrmash",
        dictionary_version: "1",
        projection_version: "note-counts-v1",
      },
      measured_at: measured,
      items: [available, { ...available, event_id: OTHER_ID, counts: {} }],
    };
    fetchMock.mockResolvedValueOnce(Response.json(data));
    const result = await source.batch?.read([EVENT_ID, OTHER_ID]);
    expect(result?.get(EVENT_ID)).toMatchObject({
      counts: { reactionCount: 0 },
      sourceMeasuredAt: new Date(measured),
      firstIndexedAt: new Date(indexed),
      projection: "note-counts-v1",
    });
    expect(result?.has(OTHER_ID)).toBe(false);

    fetchMock.mockResolvedValueOnce(
      Response.json({ ...data, measurement: {} })
    );
    await expect(source.batch?.read([EVENT_ID])).resolves.toEqual(new Map());

    fetchMock.mockResolvedValueOnce(
      Response.json({
        ...data,
        items: [
          available,
          { ...available, first_indexed_at: measured, event_id: OTHER_ID },
          available,
        ],
      })
    );
    const duplicates = await source.batch?.read([
      EVENT_ID,
      OTHER_ID,
      "c".repeat(64),
    ]);
    expect(duplicates?.has(EVENT_ID)).toBe(false);
    expect(duplicates?.has(OTHER_ID)).toBe(true);
  });

  it("keeps a confirmed zero from the native counts endpoint", async () => {
    fetchMock
      .mockResolvedValueOnce(
        Response.json({ event: { id: EVENT_ID }, partial: true })
      )
      .mockResolvedValueOnce(
        Response.json({
          reaction_count: 0,
          reply_count: 0,
          repost_count: 0,
          zap_count: 0,
          zap_msats: 0,
        })
      );

    await expect(source.readSnapshot(EVENT_ID)).resolves.toEqual({
      status: "counts",
      source: "NOSTRMASH",
      counts: {
        reactionCount: 0,
        replyCount: 0,
        repostCount: 0,
        zapCount: 0,
        zapMsats: 0n,
      },
    });
    expect(readThread).not.toHaveBeenCalled();
  });

  it("reads complete counts for the requested note from the fallback thread", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: { code: "not_found" } }, { status: 404 })
    );
    const counters = {
      likes: 8,
      replies: 2,
      reposts: 3,
      zaps: 1,
      satszapped: 21,
    };
    readThread.mockResolvedValueOnce([
      ["EVENT", "thread", { id: EVENT_ID, kind: 1 }],
      ["EVENT", "thread", { kind: 10000100, content: "invalid JSON" }],
      statsFrame(OTHER_ID, { ...counters, likes: 100 }),
      statsFrame(EVENT_ID, counters),
      ["EOSE", "thread"],
    ]);

    await expect(source.readSnapshot(EVENT_ID)).resolves.toEqual({
      status: "counts",
      source: "NOSTR_CACHE",
      counts: {
        reactionCount: 8,
        replyCount: 2,
        repostCount: 3,
        zapCount: 1,
        zapMsats: 21_000n,
      },
    });
    expect(readThread).toHaveBeenCalledWith("thread_view", {
      event_id: EVENT_ID,
    });
  });

  it("leaves missing counters unknown when the native request fails", async () => {
    fetchMock.mockRejectedValueOnce(new Error("unavailable"));
    readThread.mockResolvedValueOnce([
      ["EVENT", "thread", { id: EVENT_ID, kind: 1 }],
      statsFrame(EVENT_ID, { likes: 0 }),
    ]);

    await expect(source.readSnapshot(EVENT_ID)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("requires the fallback thread to contain the requested note", async () => {
    fetchMock.mockRejectedValueOnce(new Error("unavailable"));
    readThread.mockResolvedValueOnce([
      ["EVENT", "thread", { id: OTHER_ID, kind: 1 }],
      statsFrame(EVENT_ID, {
        likes: 8,
        replies: 2,
        reposts: 3,
        zaps: 0,
        satszapped: 0,
      }),
    ]);

    await expect(source.readSnapshot(EVENT_ID)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("keeps a native miss when the fallback thread is unavailable", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: { code: "not_found" } }, { status: 404 })
    );
    readThread.mockRejectedValueOnce(new Error("thread unavailable"));

    await expect(source.readSnapshot(EVENT_ID)).resolves.toEqual({
      status: "missing",
    });
  });

  it.each([
    { stream: "notes", kind: 1 },
    { stream: "longform", kind: 30023 },
  ] as const)(
    "includes the kind and cursor for $stream",
    async ({ stream, kind }) => {
      fetchMock.mockResolvedValueOnce(Response.json({ events: [] }));
      await source.listAuthorPage(EVENT_ID, stream, "older");

      expect(fetchMock).toHaveBeenCalledWith(
        `https://nostrmash.example/api/v1/authors/${EVENT_ID}/events?limit=100&cursor=older&kind=${kind}`,
        expect.any(Object)
      );
    }
  );

  it("passes reply pagination through to the author endpoint", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ items: [] }));
    await source.listAuthorPage(EVENT_ID, "replies", "next+page");
    expect(fetchMock).toHaveBeenCalledWith(
      `https://nostrmash.example/api/v1/authors/${EVENT_ID}/replies?limit=100&cursor=next%2Bpage`,
      expect.any(Object)
    );
  });

  it("reports an unavailable author index when its endpoint fails", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));

    await expect(
      source.listAuthorPage(EVENT_ID, "notes", null)
    ).resolves.toBeNull();
  });
});
