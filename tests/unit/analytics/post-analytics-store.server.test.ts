import { beforeEach, describe, expect, it, vi } from "vitest";

interface PublishedPostRow {
  id: string;
  nostrEventId: string | null;
  nostrEvent: unknown;
  content: string | null;
  caption: string | null;
  fileUrl: string[];
  publishedAt: Date | null;
}

interface PublishedArticleRow {
  id: string;
  nostrEventId: string | null;
  nostrEvent: unknown;
  title: string | null;
  summary: string | null;
  content: string | null;
  publishedAt: Date | null;
}

interface SyncRow {
  nextCursor: string | null;
  backfillComplete: boolean;
  updatedAt: Date;
}

interface SnapshotQuery {
  strings: readonly string[];
  values: readonly unknown[];
}

interface SnapshotRow {
  userId: string;
  nostrEventId: string;
  postId: string | null;
}

interface ObservationRow {
  userId: string;
  nostrEventId: string;
  postId: string | null;
  reactionCount: number | null;
  replyCount: number | null;
  repostCount: number | null;
  zapCount: number | null;
  zapMsats: bigint | null;
  countSource: CountSource | null;
  missingFromIndex: boolean;
  checkedAt: Date;
}

interface LatestUpdateArgs {
  where: Record<string, unknown>;
  data: Omit<ObservationRow, "userId" | "nostrEventId">;
}

interface TxClient {
  $queryRaw: () => Promise<Array<{ analyticsHistoryClearedAt: Date | null }>>;
  postPerformanceObservation: {
    create: (args: { data: ObservationRow }) => Promise<unknown>;
  };
  postPerformanceLatest: {
    createMany: (args: {
      data: ObservationRow;
      skipDuplicates: true;
    }) => Promise<unknown>;
    updateMany: (args: LatestUpdateArgs) => Promise<unknown>;
  };
}

const db = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(async () => [{ analyticsHistoryClearedAt: null }]),
    postPerformanceObservation: {
      create: vi.fn(
        async (_args: { data: ObservationRow }): Promise<unknown> => ({})
      ),
    },
    postPerformanceLatest: {
      createMany: vi.fn(
        async (_args: {
          data: ObservationRow;
          skipDuplicates: true;
        }): Promise<unknown> => ({})
      ),
      updateMany: vi.fn(
        async (_args: LatestUpdateArgs): Promise<unknown> => ({})
      ),
    },
  };
  return {
    tx,
    prisma: {
      $queryRaw: vi.fn(
        async (_query: SnapshotQuery): Promise<SnapshotRow[]> => []
      ),
      $transaction: vi.fn(
        async (run: (client: TxClient) => Promise<void>): Promise<void> => {
          await run(tx);
        }
      ),
      subscription: {
        findMany: vi.fn(
          async (_args: {
            where: { status: string };
            select: { userId: true };
          }): Promise<Array<{ userId: string }>> => []
        ),
      },
      user: {
        findMany: vi.fn(
          async (
            _args: Record<string, unknown>
          ): Promise<Array<{ id: string }>> => []
        ),
        findUnique: vi.fn(
          async (_args: {
            where: { id: string };
            select: { npub: true };
          }): Promise<{ npub: string | null } | null> => null
        ),
      },
      post: {
        findFirst: vi.fn(
          async (_args: {
            where: { userId: string; nostrEventId: string };
            select: { id: true };
          }): Promise<{ id: string } | null> => null
        ),
        findMany: vi.fn(
          async (
            _args: Record<string, unknown>
          ): Promise<PublishedPostRow[]> => []
        ),
      },
      longFormPost: {
        findMany: vi.fn(
          async (
            _args: Record<string, unknown>
          ): Promise<PublishedArticleRow[]> => []
        ),
      },
      authorEventSync: {
        findUnique: vi.fn(
          async (_args: Record<string, unknown>): Promise<SyncRow | null> =>
            null
        ),
        upsert: vi.fn(
          async (_args: Record<string, unknown>): Promise<unknown> => ({})
        ),
      },
      trackedAuthorEvent: {
        updateMany: vi.fn(async (_args: Record<string, unknown>) => ({
          count: 1,
        })),
        upsert: vi.fn(
          async (_args: {
            where: {
              userId_nostrEventId: { userId: string; nostrEventId: string };
            };
            create: Record<string, unknown>;
            update: Record<string, unknown>;
          }): Promise<unknown> => ({})
        ),
        findMany: vi.fn(
          async (_args: Record<string, unknown>): Promise<unknown[]> => []
        ),
        createMany: vi.fn(
          async (_args: {
            data: unknown[];
            skipDuplicates: boolean;
          }): Promise<unknown> => ({})
        ),
      },
      postPerformanceLatest: {
        findMany: vi.fn(
          async (_args: Record<string, unknown>): Promise<unknown[]> => []
        ),
      },
      postPerformanceObservation: {
        findMany: vi.fn(
          async (_args: Record<string, unknown>): Promise<unknown[]> => []
        ),
      },
    },
  };
});

vi.mock("~/lib/prisma.server", () => ({ prisma: db.prisma }));

const catalog = vi.hoisted(() => ({
  listContentPage: vi.fn(),
  getTrackedContent: vi.fn(),
  listContentQueues: vi.fn().mockResolvedValue([]),
  listAnalyticsFollowUps: vi.fn().mockResolvedValue([]),
}));
vi.mock("~/features/analytics/data/content-catalog.server", () => catalog);
vi.mock("~/features/analytics/content-insights.server", () => ({
  readContentDistribution: vi
    .fn()
    .mockResolvedValue({ sends: [], sightings: null }),
  readContentMilestones: vi.fn(),
  readContentPostAge: vi.fn().mockResolvedValue(null),
  readContentReactionBreakdown: vi.fn().mockResolvedValue(null),
}));

import { readContentReactionBreakdown } from "~/features/analytics/content-insights.server";
import {
  createAnalyticsDirectory,
  indexPublishedAuthorEvents,
  listPerformanceLatest,
  listPerformanceObservations,
  listTrackedAuthorEvents,
  notesBackfillComplete,
} from "~/features/analytics/data/post-analytics-store.server";
import { listDueWeeklyAnalytics } from "~/features/analytics/data/weekly-review-store.server";
import { loadPostAnalyticsPage } from "~/features/analytics/load-post-analytics.server";
import type { CountSource } from "~/features/analytics/sweep";
import type { AuthorStream, DiscoveredEvent } from "~/features/nostrmash/parse";

const EVENT_A = "a".repeat(64);
const EVENT_B = "b".repeat(64);
const PUBKEY = "c".repeat(64);

function event(overrides: Partial<DiscoveredEvent> = {}): DiscoveredEvent {
  return {
    nostrEventId: EVENT_A,
    kind: 1,
    eventCreatedAt: new Date("2099-01-02T00:00:00.000Z"),
    contentExcerpt: "hello",
    ...overrides,
  };
}

function observation(overrides: Partial<ObservationRow> = {}): ObservationRow {
  return {
    userId: "user-1",
    nostrEventId: EVENT_A,
    postId: "post-1",
    reactionCount: 2,
    replyCount: 1,
    repostCount: 0,
    zapCount: 3,
    zapMsats: 4n,
    countSource: "NOSTRMASH",
    missingFromIndex: false,
    checkedAt: new Date("2099-01-03T00:00:00.000Z"),
    ...overrides,
  };
}

describe("analytics directory", () => {
  const active = vi.fn(async (userId: string): Promise<boolean> => {
    return userId === "paid";
  });
  const directory = createAnalyticsDirectory(active);

  beforeEach(() => {
    vi.clearAllMocks();
    active.mockResolvedValue(false);
  });

  it("selects only recent Analytics viewers for self-hosted background work", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "self_hosted");
    try {
      db.prisma.user.findMany.mockResolvedValueOnce([{ id: "local-viewer" }]);
      await expect(directory.listCandidateUserIds()).resolves.toEqual([
        "local-viewer",
      ]);
      const query = db.prisma.user.findMany.mock.calls[0]?.[0];
      expect(query?.["where"]).toHaveProperty(
        "analyticsRequestedAt.gte",
        expect.any(Date)
      );
      expect(query?.["select"]).toEqual({ id: true });
      expect(db.prisma.subscription.findMany).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("only refreshes self-hosted weekly Analytics for recent viewers", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "self_hosted");
    try {
      const now = new Date("2026-12-27T00:00:00Z");
      db.prisma.user.findMany.mockResolvedValueOnce([{ id: "viewer" }]);
      await expect(listDueWeeklyAnalytics(now)).resolves.toEqual([
        { id: "viewer" },
      ]);
      expect(db.prisma.user.findMany.mock.calls[0]?.[0]).toMatchObject({
        where: {
          analyticsRequestedAt: { gte: new Date("2026-11-27T00:00:00Z") },
          analyticsNextCheckAt: { lte: now },
        },
        take: 16,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("lists unique active subscription users and delegates collection checks", async () => {
    db.prisma.subscription.findMany.mockResolvedValueOnce([
      { userId: "user-1" },
      { userId: "user-1" },
      { userId: "user-2" },
    ]);
    await expect(directory.listCandidateUserIds()).resolves.toEqual([
      "user-1",
      "user-2",
    ]);
    expect(db.prisma.subscription.findMany).toHaveBeenCalledWith({
      where: { status: "ACTIVE" },
      select: { userId: true },
    });

    db.prisma.subscription.findMany.mockResolvedValueOnce([]);
    await expect(directory.listCandidateUserIds()).resolves.toEqual([]);

    active.mockResolvedValueOnce(true);
    await expect(directory.isCollectionActive("paid")).resolves.toBe(true);
    expect(active).toHaveBeenCalledWith("paid");
    db.prisma.subscription.findMany.mockRejectedValueOnce(new Error("db down"));
    await expect(directory.listCandidateUserIds()).rejects.toThrow("db down");
    db.prisma.subscription.findMany.mockRejectedValueOnce("db string");
    await expect(directory.listCandidateUserIds()).rejects.toBe("db string");
  });

  it("converts a stored pubkey and returns null when the user or key is missing", async () => {
    db.prisma.user.findUnique.mockResolvedValueOnce(null);
    await expect(directory.pubkeyHex("missing")).resolves.toBeNull();
    db.prisma.user.findUnique.mockResolvedValueOnce({ npub: null });
    await expect(directory.pubkeyHex("user-1")).resolves.toBeNull();
    db.prisma.user.findUnique.mockResolvedValueOnce({ npub: "  " });
    await expect(directory.pubkeyHex("user-1")).resolves.toBeNull();
    db.prisma.user.findUnique.mockResolvedValueOnce({ npub: "not-a-key" });
    await expect(directory.pubkeyHex("user-1")).resolves.toBeNull();
    db.prisma.user.findUnique.mockResolvedValueOnce({
      npub: PUBKEY.toUpperCase(),
    });
    await expect(directory.pubkeyHex("user-1")).resolves.toBe(PUBKEY);
    expect(db.prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: "user-1" },
      select: { npub: true },
    });
  });

  it("returns the linked post id or null", async () => {
    db.prisma.post.findFirst.mockResolvedValueOnce(null);
    await expect(
      directory.postIdForEvent("user-1", EVENT_A)
    ).resolves.toBeNull();
    db.prisma.post.findFirst.mockResolvedValueOnce({ id: "post-1" });
    await expect(directory.postIdForEvent("user-1", EVENT_A)).resolves.toBe(
      "post-1"
    );
    expect(db.prisma.post.findFirst).toHaveBeenCalledWith({
      where: { userId: "user-1", nostrEventId: EVENT_A },
      select: { id: true },
    });
  });

  it("reads and writes author sync state", async () => {
    const stream: AuthorStream = "notes";
    db.prisma.authorEventSync.findUnique.mockResolvedValueOnce(null);
    await expect(directory.getSync("user-1", stream)).resolves.toBeNull();
    const updatedAt = new Date("2099-04-01T00:00:00.000Z");
    db.prisma.authorEventSync.findUnique.mockResolvedValueOnce({
      nextCursor: "cursor-1",
      backfillComplete: true,
      updatedAt,
    });
    await expect(directory.getSync("user-1", stream)).resolves.toEqual({
      nextCursor: "cursor-1",
      backfillComplete: true,
      updatedAt: updatedAt.getTime(),
    });

    await directory.saveSync("user-1", stream, {
      nextCursor: null,
      backfillComplete: false,
    });
    expect(db.prisma.authorEventSync.upsert).toHaveBeenCalledWith({
      where: { userId_stream: { userId: "user-1", stream: "notes" } },
      create: {
        userId: "user-1",
        stream: "notes",
        nextCursor: null,
        backfillComplete: false,
      },
      update: { nextCursor: null, backfillComplete: false },
    });
  });

  it("upserts tracked events and omits blank excerpt or date updates", async () => {
    const createdAt = new Date("2099-05-01T00:00:00.000Z");
    await directory.upsertTracked({
      userId: "user-1",
      event: event({ contentExcerpt: "note", eventCreatedAt: createdAt }),
      postId: "post-1",
    });
    expect(db.prisma.trackedAuthorEvent.upsert).toHaveBeenCalledWith({
      where: {
        userId_nostrEventId: { userId: "user-1", nostrEventId: EVENT_A },
      },
      create: {
        userId: "user-1",
        nostrEventId: EVENT_A,
        kind: 1,
        eventCreatedAt: createdAt,
        contentExcerpt: "note",
        postId: "post-1",
      },
      update: {
        postId: "post-1",
        contentExcerpt: "note",
        eventCreatedAt: createdAt,
      },
    });

    await directory.upsertTracked({
      userId: "user-1",
      event: event({ contentExcerpt: "", eventCreatedAt: null }),
      postId: null,
    });
    const blank = db.prisma.trackedAuthorEvent.upsert.mock.calls[1]?.[0];
    expect(blank?.update).toEqual({ postId: null });

    await directory.upsertTracked({
      userId: "user-1",
      event: event({ contentExcerpt: "only text", eventCreatedAt: null }),
      postId: null,
    });
    expect(
      db.prisma.trackedAuthorEvent.upsert.mock.calls[2]?.[0].update
    ).toEqual({
      postId: null,
      contentExcerpt: "only text",
    });
  });

  it("skips the snapshot query for an empty audience or a non-positive limit", async () => {
    const checkedBefore = new Date("2099-01-03T00:00:00Z");
    await expect(
      directory.oldestForSnapshot([], 5, checkedBefore)
    ).resolves.toEqual([]);
    await expect(
      directory.oldestForSnapshot(["user-1"], 0, checkedBefore)
    ).resolves.toEqual([]);
    await expect(
      directory.oldestForSnapshot(["user-1"], -1, checkedBefore)
    ).resolves.toEqual([]);
    expect(db.prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("returns the oldest snapshot rows from the raw query", async () => {
    const checkedBefore = new Date("2099-01-03T00:00:00Z");
    const rows: SnapshotRow[] = [
      { userId: "user-1", nostrEventId: EVENT_A, postId: "post-1" },
      { userId: "user-2", nostrEventId: EVENT_B, postId: null },
    ];
    db.prisma.$queryRaw.mockResolvedValueOnce(rows);
    await expect(
      directory.oldestForSnapshot(["user-1", "user-2"], 4, checkedBefore)
    ).resolves.toBe(rows);
    const query = db.prisma.$queryRaw.mock.calls[0]?.[0];
    if (!query) throw new Error("missing snapshot query");
    expect(query.values).toEqual(["user-1", "user-2", checkedBefore, 4]);
    expect(query.strings.join("")).toContain('"TrackedAuthorEvent"');
    expect(query.strings.join("")).toContain("LIMIT ");
  });

  it("puts newer uncollected notes first in the dashboard and claims an attempt once", async () => {
    const checkedAt = new Date("2099-01-03T00:15:00Z");
    const checkedBefore = new Date("2099-01-03T00:00:00Z");
    const row = { userId: "user-1", nostrEventId: EVENT_A, postId: "post-1" };
    await directory.oldestForSnapshot([row.userId], 4, checkedBefore, true);
    const query = db.prisma.$queryRaw.mock.calls[0]?.[0];
    expect(query?.strings.join(" ")).toContain(
      '(l."reactionCount" IS NULL) DESC, t."eventCreatedAt" DESC'
    );
    expect(query?.strings.join(" ")).toContain(
      'GREATEST(t."lastSnapshotAttemptAt", l."checkedAt")'
    );

    db.prisma.trackedAuthorEvent.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await expect(
      directory.claimSnapshot(row, checkedAt, checkedBefore)
    ).resolves.toBe(true);
    await expect(
      directory.claimSnapshot(row, checkedAt, checkedBefore)
    ).resolves.toBe(false);
    expect(db.prisma.trackedAuthorEvent.updateMany).toHaveBeenCalledWith({
      where: {
        userId: row.userId,
        nostrEventId: row.nostrEventId,
        OR: [
          { lastSnapshotAttemptAt: null },
          { lastSnapshotAttemptAt: { lt: checkedBefore } },
        ],
      },
      data: { lastSnapshotAttemptAt: checkedAt },
    });
  });

  it("writes an observation and the latest row in one transaction", async () => {
    const row = {
      ...observation(),
      sourceMeasuredAt: new Date("2099-01-03T00:00:02Z"),
      projection: "note-counts-v1",
    };
    await directory.appendObservation(row);
    expect(db.tx.postPerformanceObservation.create).toHaveBeenCalledWith({
      data: row,
    });
    expect(db.tx.postPerformanceLatest.createMany).toHaveBeenCalledWith({
      data: row,
      skipDuplicates: true,
    });
    expect(db.tx.postPerformanceLatest.updateMany).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        nostrEventId: EVENT_A,
        checkedAt: { lt: row.checkedAt },
      },
      data: {
        postId: "post-1",
        reactionCount: 2,
        replyCount: 1,
        repostCount: 0,
        zapCount: 3,
        zapMsats: 4n,
        countSource: "NOSTRMASH",
        sourceMeasuredAt: row.sourceMeasuredAt,
        projection: row.projection,
        missingFromIndex: false,
        checkedAt: row.checkedAt,
      },
    });

    db.tx.postPerformanceObservation.create.mockRejectedValueOnce(
      new Error("write failed")
    );
    await expect(directory.appendObservation(observation())).rejects.toThrow(
      "write failed"
    );
    db.tx.postPerformanceObservation.create.mockRejectedValueOnce(
      "write string"
    );
    await expect(directory.appendObservation(observation())).rejects.toBe(
      "write string"
    );
  });

  it("preserves NostrMash totals across fallback checks and preserves good totals across misses", async () => {
    await directory.appendObservation(
      observation({ countSource: "NOSTR_CACHE" })
    );
    expect(
      db.tx.postPerformanceLatest.updateMany.mock.lastCall?.[0].where
    ).toMatchObject({
      OR: [{ countSource: null }, { countSource: { not: "NOSTRMASH" } }],
    });

    await directory.appendObservation(
      observation({ countSource: null, missingFromIndex: true })
    );
    expect(
      db.tx.postPerformanceLatest.updateMany.mock.lastCall?.[0].where
    ).toMatchObject({ missingFromIndex: true });
  });
});

describe("published and stored analytics rows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows when a snapshot was checked and distinguishes attempted notes with no counts", async () => {
    const snapshot = observation();
    const tracked = {
      postId: "post-1",
      kind: 1,
      eventCreatedAt: null,
      contentExcerpt: "note",
      lastSnapshotAttemptAt: snapshot.checkedAt,
    };
    const laterAttempt = new Date(snapshot.checkedAt.getTime() + 60_000);
    catalog.getTrackedContent.mockResolvedValueOnce({
      ...tracked,
      nostrEventId: EVENT_A,
      lastSnapshotAttemptAt: laterAttempt,
    });
    catalog.listContentPage.mockResolvedValueOnce([
      {
        ...tracked,
        nostrEventId: EVENT_A,
        lastSnapshotAttemptAt: laterAttempt,
      },
      { ...tracked, nostrEventId: EVENT_B },
      { ...tracked, nostrEventId: "e".repeat(64), lastSnapshotAttemptAt: null },
    ]);
    db.prisma.postPerformanceLatest.findMany.mockResolvedValueOnce([snapshot]);
    db.prisma.postPerformanceObservation.findMany.mockResolvedValueOnce([
      { ...snapshot, id: "snapshot" },
    ]);

    const view = await loadPostAnalyticsPage({
      userId: "user-1",
      collectionActive: true,
      selectedEventId: EVENT_A,
    });

    expect(view.notes).toMatchObject([
      {
        status: "counts",
        countSource: "NOSTRMASH",
        checkedAt: "2099-01-03 00:00 UTC",
        lastAttemptAt: "2099-01-03 00:01 UTC",
        hasNewerAttempt: true,
      },
      {
        status: "unavailable",
        counts: null,
        checkedAt: "2099-01-03 00:00 UTC",
        lastAttemptAt: "2099-01-03 00:00 UTC",
        hasNewerAttempt: false,
      },
      { status: "not_collected", counts: null, checkedAt: null },
    ]);
    expect(view.history?.latest).toMatchObject({
      counts: { reactions: 2 },
      checkedAt: "2099-01-03 00:00 UTC",
      lastAttemptAt: "2099-01-03 00:01 UTC",
      hasNewerAttempt: true,
    });
    expect(view.history?.points[0]).toMatchObject({
      countSource: "NOSTRMASH",
      reactions: 2,
    });
    expect(readContentReactionBreakdown).toHaveBeenCalledExactlyOnceWith(
      EVENT_A,
      false
    );
  });

  it("keeps breakdown requests scoped to selected posts in the account's catalog", async () => {
    catalog.listContentPage.mockResolvedValueOnce([]);
    catalog.getTrackedContent.mockResolvedValueOnce(null);
    const view = await loadPostAnalyticsPage({
      userId: "user-1",
      collectionActive: true,
      selectedEventId: EVENT_B,
    });

    expect(catalog.getTrackedContent).toHaveBeenCalledWith("user-1", EVENT_B);
    expect(readContentReactionBreakdown).not.toHaveBeenCalled();
    expect(view.selectionMissing).toBe(true);
    expect(view.history).toBeNull();
  });

  it("reports whether the notes backfill is complete", async () => {
    db.prisma.authorEventSync.findUnique.mockResolvedValueOnce(null);
    await expect(notesBackfillComplete("user-1")).resolves.toBe(false);
    db.prisma.authorEventSync.findUnique.mockResolvedValueOnce({
      nextCursor: null,
      backfillComplete: false,
      updatedAt: new Date("2099-01-01T00:00:00.000Z"),
    });
    await expect(notesBackfillComplete("user-1")).resolves.toBe(false);
    db.prisma.authorEventSync.findUnique.mockResolvedValueOnce({
      nextCursor: "c",
      backfillComplete: true,
      updatedAt: new Date("2099-01-01T00:00:00.000Z"),
    });
    await expect(notesBackfillComplete("user-1")).resolves.toBe(true);
    expect(db.prisma.authorEventSync.findUnique).toHaveBeenCalledWith({
      where: { userId_stream: { userId: "user-1", stream: "notes" } },
      select: { backfillComplete: true },
    });
  });

  it("lists tracked events, latest rows, and observations with their query limits", async () => {
    const tracked = [{ nostrEventId: EVENT_A }];
    db.prisma.trackedAuthorEvent.findMany.mockResolvedValueOnce(tracked);
    await expect(listTrackedAuthorEvents("user-1")).resolves.toBe(tracked);
    expect(db.prisma.trackedAuthorEvent.findMany).toHaveBeenCalledWith({
      where: { userId: "user-1" },
      orderBy: [
        { eventCreatedAt: { sort: "desc", nulls: "last" } },
        { discoveredAt: "desc" },
      ],
      take: 100,
    });

    await expect(listPerformanceLatest("user-1", [])).resolves.toEqual([]);
    expect(db.prisma.postPerformanceLatest.findMany).not.toHaveBeenCalled();
    const latest = [{ nostrEventId: EVENT_A }];
    db.prisma.postPerformanceLatest.findMany.mockResolvedValueOnce(latest);
    await expect(
      listPerformanceLatest("user-1", [EVENT_A, EVENT_B])
    ).resolves.toBe(latest);
    expect(db.prisma.postPerformanceLatest.findMany).toHaveBeenCalledWith({
      where: { userId: "user-1", nostrEventId: { in: [EVENT_A, EVENT_B] } },
    });

    const observations = [{ id: "obs-1" }];
    db.prisma.postPerformanceObservation.findMany.mockResolvedValueOnce(
      observations
    );
    await expect(listPerformanceObservations("user-1", EVENT_A)).resolves.toBe(
      observations
    );
    expect(db.prisma.postPerformanceObservation.findMany).toHaveBeenCalledWith({
      where: { userId: "user-1", nostrEventId: EVENT_A },
      orderBy: { checkedAt: "asc" },
      take: 500,
    });
  });

  it("indexes published notes and articles, skipping blanks and duplicate ids", async () => {
    const publishedAt = new Date("2099-03-01T00:00:00.000Z");
    db.prisma.post.findMany.mockResolvedValueOnce([
      {
        id: "post-1",
        nostrEventId: EVENT_A.toUpperCase(),
        nostrEvent: { id: EVENT_B },
        content: "  hello   world ",
        caption: "caption",
        fileUrl: ["https://cdn.example/ignored.png"],
        publishedAt,
      },
      {
        id: "post-dup",
        nostrEventId: EVENT_A,
        nostrEvent: null,
        content: "duplicate",
        caption: null,
        fileUrl: [],
        publishedAt,
      },
      {
        id: "post-2",
        nostrEventId: "not-hex",
        nostrEvent: { id: EVENT_B },
        content: "   ",
        caption: null,
        fileUrl: ["https://cdn.example/pic.png"],
        publishedAt: null,
      },
      {
        id: "post-blank",
        nostrEventId: null,
        nostrEvent: { id: "short" },
        content: "missing",
        caption: null,
        fileUrl: [],
        publishedAt,
      },
    ]);
    db.prisma.longFormPost.findMany.mockResolvedValueOnce([
      {
        id: "article-dup",
        nostrEventId: EVENT_A,
        nostrEvent: null,
        title: "Duplicate",
        summary: null,
        content: "body",
        publishedAt,
      },
      {
        id: "article-1",
        nostrEventId: null,
        nostrEvent: { id: "d".repeat(64) },
        title: "  ",
        summary: "Hello",
        content: "ignored because summary is first",
        publishedAt,
      },
    ]);

    await expect(indexPublishedAuthorEvents("user-1")).resolves.toBe(3);
    expect(db.prisma.post.findMany).toHaveBeenCalledWith({
      where: { userId: "user-1", currentState: "PUBLISHED", repost: false },
      orderBy: { publishedAt: "desc" },
      take: 100,
      select: {
        id: true,
        nostrEventId: true,
        nostrEvent: true,
        content: true,
        caption: true,
        fileUrl: true,
        publishedAt: true,
      },
    });
    expect(db.prisma.longFormPost.findMany).toHaveBeenCalledWith({
      where: { userId: "user-1", currentState: "PUBLISHED" },
      orderBy: { publishedAt: "desc" },
      take: 100,
      select: {
        id: true,
        nostrEventId: true,
        nostrEvent: true,
        title: true,
        summary: true,
        content: true,
        publishedAt: true,
      },
    });
    expect(db.prisma.trackedAuthorEvent.createMany).toHaveBeenCalledWith({
      skipDuplicates: true,
      data: [
        {
          userId: "user-1",
          nostrEventId: EVENT_A,
          kind: 1,
          eventCreatedAt: publishedAt,
          contentExcerpt: "hello world",
          postId: "post-1",
        },
        {
          userId: "user-1",
          nostrEventId: EVENT_B,
          kind: 1,
          eventCreatedAt: null,
          contentExcerpt: "https://cdn.example/pic.png",
          postId: "post-2",
        },
        {
          userId: "user-1",
          nostrEventId: "d".repeat(64),
          kind: 30023,
          eventCreatedAt: publishedAt,
          contentExcerpt: "Hello",
          postId: null,
        },
      ],
    });
  });

  it("returns zero and skips the insert when nothing has a 64-character id", async () => {
    db.prisma.post.findMany.mockResolvedValueOnce([]);
    db.prisma.longFormPost.findMany.mockResolvedValueOnce([]);
    await expect(indexPublishedAuthorEvents("user-1")).resolves.toBe(0);

    db.prisma.post.findMany.mockResolvedValueOnce([
      {
        id: "post-1",
        nostrEventId: null,
        nostrEvent: null,
        content: null,
        caption: null,
        fileUrl: [],
        publishedAt: null,
      },
    ]);
    db.prisma.longFormPost.findMany.mockResolvedValueOnce([]);
    await expect(indexPublishedAuthorEvents("user-2")).resolves.toBe(0);
    expect(db.prisma.trackedAuthorEvent.createMany).not.toHaveBeenCalled();
  });

  it("propagates query and insert failures", async () => {
    db.prisma.post.findMany.mockRejectedValueOnce(new Error("posts down"));
    db.prisma.longFormPost.findMany.mockResolvedValueOnce([]);
    await expect(indexPublishedAuthorEvents("user-1")).rejects.toThrow(
      "posts down"
    );

    db.prisma.post.findMany.mockResolvedValueOnce([]);
    db.prisma.longFormPost.findMany.mockRejectedValueOnce("articles down");
    await expect(indexPublishedAuthorEvents("user-1")).rejects.toBe(
      "articles down"
    );

    db.prisma.post.findMany.mockResolvedValueOnce([
      {
        id: "post-1",
        nostrEventId: EVENT_A,
        nostrEvent: null,
        content: "note",
        caption: null,
        fileUrl: [],
        publishedAt: null,
      },
    ]);
    db.prisma.longFormPost.findMany.mockResolvedValueOnce([]);
    db.prisma.trackedAuthorEvent.createMany.mockRejectedValueOnce(
      new Error("insert down")
    );
    await expect(indexPublishedAuthorEvents("user-1")).rejects.toThrow(
      "insert down"
    );
  });
});
