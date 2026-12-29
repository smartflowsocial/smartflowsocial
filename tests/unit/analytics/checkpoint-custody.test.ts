import { createHash } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  protectCreatorHistorySources,
  reconcileCheckpointCustody,
} from "../../../app/features/analytics/data/checkpoint-custody.server";

const query = vi.hoisted(() => vi.fn());
vi.mock("pg", () => ({
  Pool: class {
    on = vi.fn();
    query = query;
  },
}));

const event = "a".repeat(64);
const digest = "b".repeat(64);
const key = createHash("sha256")
  .update("smartflowsocial/analytics-checkpoint-source/v1\0")
  .update(event)
  .digest();

function connection(order: string[], retained = false) {
  const tx = {
    $executeRaw: vi.fn((strings: TemplateStringsArray) => {
      if (strings[0]?.includes("advisory")) order.push("lock");
      return Promise.resolve(0);
    }),
    $queryRaw: vi.fn((strings: TemplateStringsArray) => {
      expect(strings.join("")).toContain('"AnalyticsContentCheckpoint"');
      expect(strings.join("")).toContain('"AnalyticsHistoryCorrection"');
      expect(strings.join("")).toContain('"AnalyticsQueuePublication"');
      expect(strings.join("")).toContain('"AnalyticsOpportunityObservation"');
      expect(strings.join("")).toContain('"AnalyticsFollowUp"');
      order.push("local reference recheck");
      return Promise.resolve([{ retained }]);
    }),
  };
  const db = {
    $transaction: async (run: (connection: typeof tx) => Promise<unknown>) =>
      run(tx),
  };
  return {
    tx: tx as unknown as Prisma.TransactionClient,
    db: db as unknown as PrismaClient,
  };
}

describe("creator checkpoint custody", () => {
  beforeEach(() => {
    query.mockReset();
    vi.stubEnv(
      "NOSTRMASH_CREATOR_CUSTODY_DATABASE_URL",
      "postgresql://test@localhost/test"
    );
    vi.stubEnv("NOSTRMASH_CREATOR_CUSTODY_GENERATION", "1");
    vi.stubEnv("NOSTRMASH_CREATOR_CUSTODY_DIGEST", digest);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("locks the local source and reserves each exact event once before the write", async () => {
    const order: string[] = [];
    const { tx } = connection(order);
    query.mockImplementationOnce(async () => {
      order.push("reserve");
      return { rows: [{ receipt: "1" }] };
    });
    await protectCreatorHistorySources(tx, [event, event]);
    expect(order).toEqual(["lock", "reserve"]);
    expect(query.mock.calls[0]?.[1]).toEqual(["1", digest, [key], [event]]);
    query.mockResolvedValueOnce({ rows: [] });
    await expect(protectCreatorHistorySources(tx, [event])).rejects.toThrow(
      "reservation was refused"
    );
  });

  it("releases only an exact receipt after all creator history references are absent", async () => {
    const receipt = { receipt: "7", event_id: event, reference_key: key };
    query.mockResolvedValueOnce({ rows: [receipt] });
    const retained: string[] = [];
    expect(
      await reconcileCheckpointCustody(connection(retained, true).db)
    ).toEqual({ next: "7", scanned: 1, released: 0 });
    expect(retained).toEqual(["lock", "local reference recheck"]);
    expect(query).toHaveBeenCalledTimes(1);

    const absent: string[] = [];
    query
      .mockResolvedValueOnce({ rows: [receipt] })
      .mockImplementationOnce(async () => {
        absent.push("release");
        return { rows: [{ released: true }] };
      });
    expect(await reconcileCheckpointCustody(connection(absent).db)).toEqual({
      next: "7",
      scanned: 1,
      released: 1,
    });
    expect(absent).toEqual(["lock", "local reference recheck", "release"]);
    expect(query.mock.calls.at(-1)?.[1]).toEqual(["1", digest, "7", key]);
  });
});
