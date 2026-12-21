import { createHash } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";
import { finalizeEvent, generateSecretKey } from "nostr-tools";
import { afterEach, expect, it, vi } from "vitest";

import {
  protectPostReferences,
  protectScheduledPostSources,
  reconcilePostReferences,
} from "../../../app/features/posts/repositories/post-reference-custody.server";
import { schedulePostInTx } from "../../../app/features/posts/repositories/schedule-post-data.server";

const query = vi.hoisted(() => vi.fn());
vi.mock("pg", () => ({
  Pool: class {
    query = query;
  },
}));

const parent = "a".repeat(64);
const reply = "b".repeat(64);

function enableCustody() {
  vi.stubEnv("NOSTRMASH_SCHEDULED_REFERENCE_CUSTODY", "true");
  vi.stubEnv(
    "NOSTRMASH_USER_CUSTODY_DATABASE_URL",
    "postgresql://test@localhost/test"
  );
  vi.stubEnv("NOSTRMASH_USER_CUSTODY_GENERATION", "1");
  vi.stubEnv("NOSTRMASH_USER_CUSTODY_DIGEST", "c".repeat(64));
}

afterEach(() => {
  vi.unstubAllEnvs();
  query.mockReset();
});

it("keeps staged scheduled-post custody off until explicitly enabled", async () => {
  vi.stubEnv("NOSTRMASH_SCHEDULED_REFERENCE_CUSTODY", "false");
  const tx = { $executeRaw: vi.fn() };
  await protectPostReferences(
    tx as unknown as Prisma.TransactionClient,
    parent
  );
  expect(tx.$executeRaw).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
});

it("holds both exact scheduled references before allowing the producer commit", async () => {
  enableCustody();
  const order: string[] = [];
  const tx = {
    $executeRaw: vi.fn((strings: TemplateStringsArray) => {
      if (strings[0]?.includes("advisory")) order.push("source lock");
      return Promise.resolve(0);
    }),
  } as unknown as Prisma.TransactionClient;
  query.mockImplementationOnce(async () => {
    order.push("reserve both");
    return { rows: [{ receipt: "1" }, { receipt: "2" }] };
  });
  await protectPostReferences(tx, reply, parent);
  expect(order).toEqual(["source lock", "reserve both"]);
  expect(query.mock.calls[0]?.[1]).toEqual([
    "1",
    "c".repeat(64),
    [expect.any(Buffer), expect.any(Buffer)],
    [parent, reply],
  ]);
  query.mockResolvedValueOnce({ rows: [{ receipt: "1" }] });
  await expect(protectPostReferences(tx, reply, parent)).rejects.toThrow(
    "reservation was refused"
  );
});

it("reserves a signed related kind-1 source for scheduling and leaves a draft unpinned", async () => {
  enableCustody();
  const signed = finalizeEvent(
    { kind: 1, tags: [], content: "Published source", created_at: 1700000000 },
    generateSecretKey()
  );
  const tx = {
    $executeRaw: vi.fn(),
    post: {
      findMany: vi.fn().mockResolvedValue([
        { nostrEventId: signed.id, signedEvent: signed, nostrEvent: null },
        {
          nostrEventId: reply,
          signedEvent: { ...signed, id: reply },
          nostrEvent: null,
        },
      ]),
    },
  };
  const connection = tx as unknown as Parameters<
    typeof protectScheduledPostSources
  >[0];
  await protectScheduledPostSources(
    connection,
    { quoteOfPostId: "source" },
    false
  );
  expect(tx.post.findMany).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
  query.mockResolvedValueOnce({ rows: [{ receipt: "1" }] });
  await protectScheduledPostSources(
    connection,
    { quoteOfPostId: "source", repostOfPostId: "bad-source" },
    true
  );
  expect(query.mock.calls[0]?.[1]).toEqual([
    "1",
    "c".repeat(64),
    [expect.any(Buffer)],
    [signed.id],
  ]);
});

it("reconciles only its own receipt after locking and rechecking the post source", async () => {
  enableCustody();
  const key = createHash("sha256")
    .update("smartflowsocial/scheduled-post-source/v1\0")
    .update(parent)
    .digest();
  const order: string[] = [];
  const tx = {
    $executeRaw: vi.fn((strings: TemplateStringsArray) => {
      if (strings[0]?.includes("advisory")) order.push("source lock");
      return Promise.resolve(0);
    }),
    $queryRaw: vi.fn((strings: TemplateStringsArray) => {
      expect(strings.join("")).toContain("\"currentState\"='CANCELLED'");
      order.push("local source");
      return Promise.resolve([{ retained: false }]);
    }),
  };
  const db = {
    $transaction: (run: (connection: typeof tx) => Promise<unknown>) => run(tx),
  } as unknown as PrismaClient;
  await expect(reconcilePostReferences(db, "0", 33)).rejects.toThrow(
    "bounded receipt page"
  );
  query.mockResolvedValueOnce({
    rows: [
      { receipt: "1", event_id: parent, reference_key: key },
      { receipt: "2", event_id: reply, reference_key: key },
    ],
  });
  query.mockImplementationOnce(async () => {
    order.push("release");
    return { rows: [{ released: true }] };
  });
  expect(await reconcilePostReferences(db)).toEqual({
    next: "2",
    scanned: 2,
    released: 1,
  });
  expect(order).toEqual(["source lock", "local source", "release"]);
  expect(query.mock.calls[1]?.[1]).toEqual(["1", "c".repeat(64), "1", key]);
});

it("holds an exact predecessor before an existing post is rescheduled", async () => {
  enableCustody();
  const tx = {
    $executeRaw: vi.fn(),
    post: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ replyToEventId: parent }),
      update: vi.fn(),
    },
    postStateTransition: { create: vi.fn() },
  };
  query.mockImplementationOnce(async () => {
    expect(tx.post.update).not.toHaveBeenCalled();
    return { rows: [{ receipt: "1" }] };
  });
  await schedulePostInTx(
    tx as unknown as Parameters<typeof schedulePostInTx>[0],
    "post",
    {
      scheduledAtUtc: new Date("2027-01-01T12:00:00Z"),
      enqueueIdempotencyKey: "once",
    },
    "DRAFT",
    "SCHEDULED",
    "scheduled"
  );
  expect(tx.post.update).toHaveBeenCalledOnce();
  expect(tx.postStateTransition.create).toHaveBeenCalledOnce();
});

it("verifies and deduplicates standalone short and long-form signed dependencies", async () => {
  enableCustody();
  const signed = finalizeEvent(
    {
      kind: 30023,
      tags: [
        ["e", parent],
        ["q", parent],
        ["E", reply],
        ["p", "c".repeat(64)],
      ],
      content: "article",
      created_at: 1700000000,
    },
    generateSecretKey()
  );
  const tx = { $executeRaw: vi.fn() } as unknown as Parameters<
    typeof protectScheduledPostSources
  >[0];
  await protectScheduledPostSources(tx, { signedEvent: signed }, false);
  expect(query).not.toHaveBeenCalled();
  query.mockResolvedValueOnce({ rows: [{ receipt: "3" }, { receipt: "4" }] });
  await protectScheduledPostSources(
    tx,
    { signedEvent: signed, nostrEvent: signed },
    true
  );
  expect(query.mock.calls[0]?.[1]).toEqual([
    "1",
    "c".repeat(64),
    [expect.any(Buffer), expect.any(Buffer)],
    [parent, reply],
  ]);
  await expect(
    protectScheduledPostSources(
      tx,
      { signedEvent: { ...signed, content: "changed" } },
      true
    )
  ).rejects.toThrow("coverage");
  expect(query).toHaveBeenCalledOnce();
});

it("reserves signed sources on publishing and leaves unrelated drafts alone", async () => {
  enableCustody();
  const { protectPersistedPost } =
    await import("../../../app/features/posts/repositories/post-reference-custody.server");
  const signedEvent = finalizeEvent(
    { kind: 30023, content: "article", tags: [["e", parent]], created_at: 123 },
    generateSecretKey()
  );
  const tx = { $executeRaw: vi.fn() } as unknown as Parameters<
    typeof protectPersistedPost
  >[0];
  const row = { signedEvent, currentState: "DRAFT", publishedAt: null };
  await protectPersistedPost(tx, row);
  expect(query).not.toHaveBeenCalled();
  query.mockResolvedValueOnce({ rows: [{ receipt: "1" }] });
  await protectPersistedPost(tx, { ...row, currentState: "PUBLISHING" });
  expect((query.mock.calls[0]?.[1] as unknown[])[3]).toEqual([parent]);
});

it("protects the full contest snapshot and refuses missing evidence", async () => {
  enableCustody();
  const { protectContestSources } =
    await import("../../../app/features/posts/repositories/post-reference-custody.server");
  const tx = { $executeRaw: vi.fn() } as unknown as Prisma.TransactionClient;
  await expect(protectContestSources(tx, [""])).rejects.toThrow(
    "Missing contest evidence"
  );
  const ids = Array.from({ length: 6 }, (_, i) => String(i).repeat(64));
  query.mockResolvedValueOnce({ rows: ids.map((receipt) => ({ receipt })) });
  await protectContestSources(tx, [...ids, ids[0]!]);
  expect((query.mock.calls[0]?.[1] as unknown[])[3]).toEqual(ids);
});
