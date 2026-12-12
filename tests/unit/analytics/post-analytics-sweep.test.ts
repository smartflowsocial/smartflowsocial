import { describe, expect, it, vi, type Mock } from "vitest";

import { notePerformanceStatus } from "~/features/analytics/status";
import {
  collectUserPostAnalytics,
  pickDiscovery,
  runPostAnalyticsSweep,
  type AnalyticsDirectory,
  type ObservationInput,
  type PostAnalyticsSource,
  type SnapshotTarget,
  type SyncState,
} from "~/features/analytics/sweep";
import type {
  AuthorPage,
  AuthorStream,
  DiscoveredEvent,
  EventCountsSnapshot,
} from "~/features/nostrmash/parse";

const EVENT_A = "a".repeat(64);
const EVENT_B = "b".repeat(64);
const PUBKEY = "c".repeat(64);

function event(id: string, kind = 1): DiscoveredEvent {
  return {
    nostrEventId: id,
    kind,
    eventCreatedAt: new Date("2026-01-01T00:00:00.000Z"),
    contentExcerpt: `note ${id.slice(0, 4)}`,
  };
}

function counts(reactionCount: number): EventCountsSnapshot {
  return {
    reactionCount,
    replyCount: 0,
    repostCount: 0,
    zapCount: 0,
    zapMsats: 0n,
  };
}

interface Memory {
  active: Set<string>;
  pubkeys: Map<string, string>;
  posts: Map<string, string>;
  syncs: Map<string, SyncState>;
  tracked: Map<string, SnapshotTarget & { excerpt: string }>;
  observations: ObservationInput[];
  clock: number;
}

function key(userId: string, eventId: string): string {
  return `${userId}:${eventId}`;
}

function syncKey(userId: string, stream: AuthorStream): string {
  return `${userId}:${stream}`;
}

function createDirectory(memory: Memory): AnalyticsDirectory {
  const attempts = new Map<string, number>();
  return {
    async listCandidateUserIds() {
      return [...memory.pubkeys.keys()];
    },
    async isCollectionActive(userId) {
      return memory.active.has(userId);
    },
    async indexPublished() {
      return 0;
    },
    async pubkeyHex(userId) {
      return memory.pubkeys.get(userId) ?? null;
    },
    async postIdForEvent(userId, nostrEventId) {
      return memory.posts.get(key(userId, nostrEventId)) ?? null;
    },
    async getSync(userId, stream) {
      return memory.syncs.get(syncKey(userId, stream)) ?? null;
    },
    async saveSync(userId, stream, state) {
      memory.clock += 1;
      memory.syncs.set(syncKey(userId, stream), {
        ...state,
        updatedAt: memory.clock,
      });
    },
    async upsertTracked(row) {
      memory.tracked.set(key(row.userId, row.event.nostrEventId), {
        userId: row.userId,
        nostrEventId: row.event.nostrEventId,
        postId: row.postId,
        excerpt: row.event.contentExcerpt,
      });
    },
    async oldestForSnapshot(userIds, limit, checkedBefore) {
      const latest = new Map(attempts);
      memory.observations.forEach((row) => {
        const eventKey = key(row.userId, row.nostrEventId);
        latest.set(
          eventKey,
          Math.max(latest.get(eventKey) ?? 0, row.checkedAt.getTime())
        );
      });
      return [...memory.tracked.values()]
        .filter((row) => userIds.includes(row.userId))
        .filter((row) => {
          const checkedAt = latest.get(key(row.userId, row.nostrEventId));
          return checkedAt === undefined || checkedAt < checkedBefore.getTime();
        })
        .sort((left, right) => {
          const leftAt = latest.get(key(left.userId, left.nostrEventId));
          const rightAt = latest.get(key(right.userId, right.nostrEventId));
          if (leftAt === undefined && rightAt === undefined) return 0;
          if (leftAt === undefined) return -1;
          if (rightAt === undefined) return 1;
          return leftAt - rightAt;
        })
        .slice(0, limit)
        .map(({ userId, nostrEventId, postId }) => ({
          userId,
          nostrEventId,
          postId,
        }));
    },
    async claimSnapshot(target, checkedAt, checkedBefore) {
      const eventKey = key(target.userId, target.nostrEventId);
      if ((attempts.get(eventKey) ?? 0) >= checkedBefore.getTime())
        return false;
      attempts.set(eventKey, checkedAt.getTime());
      return true;
    },
    async appendObservation(row) {
      memory.observations.push(row);
      const tracked = memory.tracked.get(key(row.userId, row.nostrEventId));
      if (tracked) tracked.postId = row.postId;
    },
  };
}

function createClient(pages: AuthorPage[]): PostAnalyticsSource & {
  listAuthorPage: Mock;
  readSnapshot: Mock;
} {
  const listAuthorPage = vi.fn(
    async () => pages.shift() ?? { events: [], nextCursor: null }
  );
  const readSnapshot = vi.fn(async () => ({
    status: "counts" as const,
    counts: counts(1),
    source: "NOSTRMASH" as const,
  }));
  return { listAuthorPage, readSnapshot };
}

describe("paid post analytics sweep", () => {
  it("collects a paid profile and skips an expired one", async () => {
    const memory: Memory = {
      active: new Set(["paid"]),
      pubkeys: new Map([
        ["paid", PUBKEY],
        ["expired", "d".repeat(64)],
      ]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const client = createClient([
      { events: [event(EVENT_A)], nextCursor: null },
    ]);
    const result = await runPostAnalyticsSweep(
      client,
      createDirectory(memory),
      {
        batchSize: 10,
        concurrency: 1,
      }
    );

    expect(result.activeUsers).toBe(1);
    expect(result.candidates).toBe(2);
    expect(client.listAuthorPage).toHaveBeenCalledTimes(1);
    expect(client.listAuthorPage).toHaveBeenCalledWith(PUBKEY, "notes", null);
    expect(memory.observations).toHaveLength(1);
    expect(memory.observations[0]?.userId).toBe("paid");
  });

  it("links a SmartFlow post and keeps an external note without one", async () => {
    const memory: Memory = {
      active: new Set(["paid"]),
      pubkeys: new Map([["paid", PUBKEY]]),
      posts: new Map([[key("paid", EVENT_A), "post-1"]]),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const client = createClient([
      { events: [event(EVENT_A), event(EVENT_B)], nextCursor: null },
    ]);
    await runPostAnalyticsSweep(client, createDirectory(memory), {
      batchSize: 10,
      concurrency: 1,
    });

    const linked = memory.observations.find(
      (row) => row.nostrEventId === EVENT_A
    );
    const external = memory.observations.find(
      (row) => row.nostrEventId === EVENT_B
    );
    expect(linked?.postId).toBe("post-1");
    expect(external?.postId).toBeNull();
    expect(external?.missingFromIndex).toBe(false);
  });

  it("stores a miss with null counts instead of zeros", async () => {
    const memory: Memory = {
      active: new Set(["paid"]),
      pubkeys: new Map([["paid", PUBKEY]]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const client = createClient([
      { events: [event(EVENT_A)], nextCursor: null },
    ]);
    client.readSnapshot.mockResolvedValue({ status: "missing" });
    await runPostAnalyticsSweep(client, createDirectory(memory), {
      batchSize: 10,
      concurrency: 1,
    });

    expect(memory.observations).toEqual([
      expect.objectContaining({
        nostrEventId: EVENT_A,
        missingFromIndex: true,
        reactionCount: null,
        replyCount: null,
        repostCount: null,
        zapCount: null,
        zapMsats: null,
      }),
    ]);
    expect(
      notePerformanceStatus({
        missingFromIndex: true,
        reactionCount: null,
        replyCount: null,
        repostCount: null,
        zapCount: null,
        zapMsats: null,
      })
    ).toBe("missing");
  });

  it("appends a second observation and points the latest counts at it", async () => {
    const memory: Memory = {
      active: new Set(["paid"]),
      pubkeys: new Map([["paid", PUBKEY]]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const directory = createDirectory(memory);
    const first = createClient([
      { events: [event(EVENT_A)], nextCursor: null },
    ]);
    first.readSnapshot.mockResolvedValue({
      status: "counts",
      counts: counts(2),
      source: "NOSTRMASH",
    });
    await runPostAnalyticsSweep(first, directory, {
      batchSize: 10,
      concurrency: 1,
      now: new Date("2026-01-01T00:00:00Z"),
    });

    const second = createClient([
      { events: [event(EVENT_A)], nextCursor: null },
    ]);
    second.readSnapshot.mockResolvedValue({
      status: "counts",
      counts: counts(9),
      source: "NOSTRMASH",
    });
    await runPostAnalyticsSweep(second, directory, {
      batchSize: 10,
      concurrency: 1,
      now: new Date("2026-01-01T01:00:00Z"),
    });

    expect(memory.observations.map((row) => row.reactionCount)).toEqual([2, 9]);
    const latest = memory.observations[memory.observations.length - 1];
    expect(latest?.reactionCount).toBe(9);
    expect(memory.observations[0]?.reactionCount).toBe(2);
    expect(
      notePerformanceStatus({
        missingFromIndex: false,
        reactionCount: 0,
        replyCount: 0,
        repostCount: 0,
        zapCount: 0,
        zapMsats: 0n,
      })
    ).toBe("zero");
  });

  it("keeps history after the subscription lapses", async () => {
    const memory: Memory = {
      active: new Set(["paid"]),
      pubkeys: new Map([["paid", PUBKEY]]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const directory = createDirectory(memory);
    await runPostAnalyticsSweep(
      createClient([{ events: [event(EVENT_A)], nextCursor: null }]),
      directory,
      { batchSize: 10, concurrency: 1 }
    );
    memory.active.delete("paid");
    const client = createClient([
      { events: [event(EVENT_B)], nextCursor: null },
    ]);
    const result = await runPostAnalyticsSweep(client, directory, {
      batchSize: 10,
      concurrency: 1,
    });

    expect(result.activeUsers).toBe(0);
    expect(client.listAuthorPage).not.toHaveBeenCalled();
    expect(memory.observations).toHaveLength(1);
    expect(memory.tracked.size).toBe(1);
  });

  it("continues a notes walk with the saved cursor", async () => {
    const memory: Memory = {
      active: new Set(["paid"]),
      pubkeys: new Map([["paid", PUBKEY]]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const directory = createDirectory(memory);
    const first = createClient([
      { events: [event(EVENT_A)], nextCursor: "cursor-1" },
    ]);
    await runPostAnalyticsSweep(first, directory, {
      batchSize: 4,
      concurrency: 1,
    });
    const second = createClient([
      { events: [event(EVENT_B)], nextCursor: null },
    ]);
    await runPostAnalyticsSweep(second, directory, {
      batchSize: 4,
      concurrency: 1,
    });

    expect(second.listAuthorPage).toHaveBeenCalledWith(
      PUBKEY,
      "notes",
      "cursor-1"
    );
    expect(memory.tracked.size).toBe(2);
  });

  it("gives the next unpaid profile a turn after a failed check", async () => {
    const memory: Memory = {
      active: new Set(["a-user", "b-user"]),
      pubkeys: new Map([
        ["a-user", PUBKEY],
        ["b-user", "d".repeat(64)],
      ]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const directory = createDirectory(memory);
    const client = createClient([]);
    client.listAuthorPage
      .mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        events: [event(EVENT_A)],
        nextCursor: null,
      });

    await runPostAnalyticsSweep(client, directory, {
      batchSize: 2,
      concurrency: 1,
    });
    await runPostAnalyticsSweep(client, directory, {
      batchSize: 2,
      concurrency: 1,
    });

    expect(client.listAuthorPage).toHaveBeenNthCalledWith(
      1,
      PUBKEY,
      "notes",
      null
    );
    expect(client.listAuthorPage).toHaveBeenNthCalledWith(
      2,
      "d".repeat(64),
      "notes",
      null
    );
    expect(memory.tracked.has(key("b-user", EVENT_A))).toBe(true);
    expect(memory.tracked.has(key("a-user", EVENT_A))).toBe(false);
  });

  it("indexes the requested profile even when another profile is waiting", async () => {
    const memory: Memory = {
      active: new Set(["a-user", "b-user"]),
      pubkeys: new Map([
        ["a-user", PUBKEY],
        ["b-user", "d".repeat(64)],
      ]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const client = createClient([
      { events: [event(EVENT_A)], nextCursor: null },
    ]);
    const result = await collectUserPostAnalytics(
      client,
      createDirectory(memory),
      "b-user",
      { snapshotLimit: 1, concurrency: 1 }
    );

    expect(result.discovered).toBe(1);
    expect(result.snapshotted).toBe(1);
    expect(client.listAuthorPage).toHaveBeenCalledTimes(1);
    expect(client.listAuthorPage).toHaveBeenCalledWith(
      "d".repeat(64),
      "notes",
      null
    );
    expect(memory.observations[0]?.userId).toBe("b-user");
  });

  it("uses the note snapshot instead of the counters embedded in an author page", async () => {
    const memory: Memory = {
      active: new Set(["b-user"]),
      pubkeys: new Map([["b-user", "d".repeat(64)]]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const listed = { ...event(EVENT_A), counts: counts(8) };
    const client = createClient([{ events: [listed], nextCursor: null }]);
    const result = await collectUserPostAnalytics(
      client,
      createDirectory(memory),
      "b-user",
      { snapshotLimit: 1, concurrency: 1 }
    );

    expect(result).toEqual({
      discovered: 1,
      snapshotted: 1,
      unavailable: false,
    });
    expect(client.readSnapshot).toHaveBeenCalledWith(EVENT_A);
    expect(memory.observations[0]?.reactionCount).toBe(1);
    expect(memory.tracked.has(`b-user:${EVENT_A}`)).toBe(true);
  });

  it("reads notes from the start when that stream is requested", async () => {
    const memory: Memory = {
      active: new Set(["b-user"]),
      pubkeys: new Map([["b-user", "d".repeat(64)]]),
      posts: new Map(),
      syncs: new Map([
        [
          "b-user:notes",
          { nextCursor: null, backfillComplete: true, updatedAt: 1 },
        ],
      ]),
      tracked: new Map(),
      observations: [],
      clock: 1,
    };
    const client = createClient([
      { events: [event(EVENT_A)], nextCursor: "more" },
    ]);
    await collectUserPostAnalytics(client, createDirectory(memory), "b-user", {
      snapshotLimit: 0,
      concurrency: 1,
      stream: "notes",
    });

    expect(client.listAuthorPage).toHaveBeenCalledWith(
      "d".repeat(64),
      "notes",
      null
    );
    expect(memory.tracked.has(`b-user:${EVENT_A}`)).toBe(true);
    expect(memory.syncs.get("b-user:notes")).toMatchObject({
      backfillComplete: true,
      nextCursor: null,
    });
  });

  it("reports a notes check that got no answer", async () => {
    const memory: Memory = {
      active: new Set(["b-user"]),
      pubkeys: new Map([["b-user", "d".repeat(64)]]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const client = createClient([]);
    client.listAuthorPage.mockReset();
    client.listAuthorPage.mockResolvedValueOnce(null);
    const result = await collectUserPostAnalytics(
      client,
      createDirectory(memory),
      "b-user",
      { snapshotLimit: 1, concurrency: 1, stream: "notes" }
    );

    expect(result).toEqual({
      discovered: 0,
      snapshotted: 0,
      unavailable: true,
    });
    expect(memory.tracked.size).toBe(0);
  });

  it("recovers engagement for a published post when author discovery fails and a miss is already stored", async () => {
    const userId = "paid";
    const target = { userId, nostrEventId: EVENT_A, postId: "post-1" };
    const memory: Memory = {
      active: new Set([userId]),
      pubkeys: new Map([[userId, PUBKEY]]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [
        {
          ...target,
          reactionCount: null,
          replyCount: null,
          repostCount: null,
          zapCount: null,
          zapMsats: null,
          countSource: null,
          missingFromIndex: true,
          checkedAt: new Date("2026-01-01T00:00:00Z"),
        },
      ],
      clock: 0,
    };
    const directory = createDirectory(memory);
    directory.indexPublished = async () => {
      memory.tracked.set(key(userId, EVENT_A), { ...target, excerpt: "hello" });
      return 1;
    };
    const client = createClient([]);
    client.listAuthorPage.mockResolvedValue(null);
    const result = await collectUserPostAnalytics(client, directory, userId, {
      snapshotLimit: 1,
      now: new Date("2026-01-01T01:00:00Z"),
      stream: "notes",
    });

    expect(result).toEqual({
      discovered: 0,
      snapshotted: 1,
      unavailable: true,
    });
    expect(memory.observations[1]).toMatchObject({
      ...target,
      reactionCount: 1,
      missingFromIndex: false,
    });
  });

  it("saves canonical batch results and falls back only for absent members", async () => {
    const userId = "paid";
    const memory: Memory = {
      active: new Set([userId]),
      pubkeys: new Map([[userId, PUBKEY]]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const client = createClient([
      { events: [event(EVENT_A), event(EVENT_B)], nextCursor: null },
    ]);
    const sourceMeasuredAt = new Date("2026-01-01T01:00:03Z");
    const batch = vi.fn(
      async () =>
        new Map([
          [
            EVENT_A,
            {
              status: "counts",
              source: "NOSTRMASH",
              counts: counts(7),
              sourceMeasuredAt,
              projection: "note-counts-v1",
            } as const,
          ],
        ])
    );
    const outcome = await runPostAnalyticsSweep(
      { ...client, batch: { size: 20, read: batch } },
      createDirectory(memory),
      { batchSize: 10, concurrency: 1, now: new Date("2026-01-01T01:00:00Z") }
    );
    expect(outcome.snapshotted).toBe(2);
    expect(batch).toHaveBeenCalledWith([EVENT_A, EVENT_B]);
    expect(client.readSnapshot).toHaveBeenCalledExactlyOnceWith(EVENT_B);
    expect(memory.observations[0]).toMatchObject({
      nostrEventId: EVENT_A,
      reactionCount: 7,
      sourceMeasuredAt,
      projection: "note-counts-v1",
    });
  });

  it("gives other posts a turn when an earlier snapshot is unavailable", async () => {
    const userId = "paid";
    const memory: Memory = {
      active: new Set([userId]),
      pubkeys: new Map([[userId, PUBKEY]]),
      posts: new Map(),
      syncs: new Map(),
      tracked: new Map(),
      observations: [],
      clock: 0,
    };
    const directory = createDirectory(memory);
    const source = createClient([
      { events: [event(EVENT_A), event(EVENT_B)], nextCursor: null },
    ]);
    source.readSnapshot.mockResolvedValueOnce({ status: "unavailable" });

    const initial = await runPostAnalyticsSweep(source, directory, {
      batchSize: 2,
      concurrency: 1,
      now: new Date("2026-01-01T01:00:00Z"),
    });
    expect(initial.snapshotted).toBe(0);
    expect(memory.observations).toHaveLength(0);

    const next = await runPostAnalyticsSweep(source, directory, {
      batchSize: 2,
      concurrency: 1,
      now: new Date("2026-01-01T02:00:00Z"),
    });
    expect(next.snapshotted).toBe(1);
    expect(source.readSnapshot.mock.calls).toEqual([[EVENT_A], [EVENT_B]]);
    expect(memory.observations[0]?.nostrEventId).toBe(EVENT_B);
  });
});

describe("pickDiscovery", () => {
  it("refreshes the stalest finished stream from the first page", () => {
    expect(
      pickDiscovery({
        notes: { nextCursor: null, backfillComplete: true, updatedAt: 5 },
        replies: { nextCursor: null, backfillComplete: true, updatedAt: 1 },
        longform: { nextCursor: null, backfillComplete: true, updatedAt: 4 },
      })
    ).toEqual({ stream: "replies", cursor: null, refresh: true });
  });
});
