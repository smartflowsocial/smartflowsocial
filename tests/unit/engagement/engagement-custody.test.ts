import { createHash } from "node:crypto";

import type { PrismaClient } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  reconcileEngagementCustody,
  writeEngagementWithCustody,
} from "../../../app/features/engagement/repositories/engagement-custody.server";
import {
  upsertEngagementItemState,
  upsertLinkedActionForEngagementItem,
} from "../../../app/features/engagement/repositories/engagement-item-state.server";

const { query, repository } = vi.hoisted(() => ({
  query: vi.fn(),
  repository: {
    engagementItemState: { upsert: vi.fn() },
    engagementLinkedAction: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock("pg", () => ({
  Pool: class {
    on = vi.fn();
    query = query;
  },
}));
vi.mock("~/lib/prisma.server", () => ({ prisma: repository }));

const event = "a".repeat(64);
const key = createHash("sha256")
  .update("smartflowsocial/engagement-source/v1\0")
  .update(event)
  .digest();

function connection(order: string[], present = false): PrismaClient {
  const tx = {
    $executeRaw: vi.fn((strings: TemplateStringsArray) => {
      if (strings[0]?.includes("advisory")) order.push("lock");
      return Promise.resolve(0);
    }),
    engagementItemState: {
      findFirst: vi.fn(async () => {
        order.push("source");
        return present ? { id: "source" } : null;
      }),
    },
  };
  return {
    $transaction: vi.fn(
      async (run: (connection: typeof tx) => Promise<unknown>) => {
        try {
          const result = await run(tx);
          order.push("commit");
          return result;
        } catch (error) {
          order.push("rollback");
          throw error;
        }
      }
    ),
  } as unknown as PrismaClient;
}

describe("engagement custody", () => {
  beforeEach(() => {
    query.mockReset();
    repository.engagementItemState.upsert.mockReset();
    repository.engagementLinkedAction.create.mockReset();
    vi.stubEnv(
      "NOSTRMASH_USER_CUSTODY_DATABASE_URL",
      "postgresql://test@localhost/test"
    );
    vi.stubEnv("NOSTRMASH_USER_CUSTODY_GENERATION", "1");
    vi.stubEnv("NOSTRMASH_USER_CUSTODY_DIGEST", "b".repeat(64));
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reserves before a source write and leaves a recoverable receipt on local rollback", async () => {
    const order: string[] = [];
    query.mockImplementationOnce(async () => {
      order.push("reserve");
      return { rows: [{ receipt: "4" }] };
    });
    await expect(
      writeEngagementWithCustody(connection(order), event, async () => {
        order.push("write");
        throw new Error("local failure");
      })
    ).rejects.toThrow("local failure");
    expect(order).toEqual(["lock", "reserve", "write", "rollback"]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("holds a present reference and releases only an exact absent receipt", async () => {
    query.mockResolvedValueOnce({
      rows: [{ receipt: "4", event_id: event, reference_key: key }],
    });
    const present: string[] = [];
    expect(await reconcileEngagementCustody(connection(present, true))).toEqual(
      { next: "4", scanned: 1, released: 0 }
    );
    expect(present).toEqual(["lock", "source", "commit"]);
    query.mockResolvedValueOnce({
      rows: [{ receipt: "4", event_id: event, reference_key: key }],
    });
    const missing: string[] = [];
    query.mockImplementationOnce(async () => {
      missing.push("release");
      return { rows: [{ released: true }] };
    });
    expect(await reconcileEngagementCustody(connection(missing))).toEqual({
      next: "4",
      scanned: 1,
      released: 1,
    });
    expect(missing).toEqual(["lock", "source", "release", "commit"]);
    expect(query.mock.calls.at(-1)?.[1]).toEqual([
      "1",
      "b".repeat(64),
      "4",
      key,
    ]);
  });

  it("uses the same exact reservation for both engagement repository writers", async () => {
    repository.engagementItemState.upsert.mockResolvedValue({ id: "stored" });
    const tx = {
      ...repository,
      $executeRaw: vi.fn().mockResolvedValue(0),
    };
    repository.$transaction.mockImplementation(
      (run: (connection: typeof tx) => Promise<unknown>) => run(tx)
    );
    query.mockResolvedValue({ rows: [{ receipt: "1" }] });

    await upsertEngagementItemState("user", event, false, "IGNORED");
    await upsertLinkedActionForEngagementItem({
      userId: "user",
      eventId: event,
      kind: "DRAFT",
    });

    expect(query.mock.calls.map((call) => call[1])).toEqual([
      ["1", "b".repeat(64), key, event],
      ["1", "b".repeat(64), key, event],
    ]);
    expect(repository.engagementItemState.upsert).toHaveBeenCalledTimes(2);
    expect(repository.engagementLinkedAction.create).toHaveBeenCalledOnce();
  });
});
