import { afterEach, expect, it, vi } from "vitest";

import {
  exactPostSource,
  financialCustody,
  protectFinancialNotes,
  qualifyingNotes,
} from "../../../app/lib/nostrmash-financial-custody.server";

const query = vi.hoisted(() => vi.fn());
vi.mock("pg", () => ({
  Pool: class {
    on = vi.fn();
    query = query;
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
const note = "a".repeat(64);

it("uses exact qualifying notes only and rejects incomplete snapshots", () => {
  expect(
    qualifyingNotes([
      {
        qualifyingActions: [
          { kind: 1, eventId: note },
          { kind: 7, eventId: "b".repeat(64) },
        ],
      },
    ])
  ).toEqual([note]);
  expect(() => qualifyingNotes([{}])).toThrow();
  expect(() =>
    qualifyingNotes([{ qualifyingActions: [{ kind: 1, eventId: "" }] }])
  ).toThrow();
  expect(exactPostSource(note, null)).toBe(note);
  expect(() => exactPostSource("missing", null)).toThrow();
  expect(() =>
    exactPostSource("post", { nostrEventId: note, signedEvent: { id: note } })
  ).toThrow();
});
it("fails closed on partial configuration or a refused receipt", async () => {
  expect(financialCustody()).toBeNull();
  vi.stubEnv("NOSTRMASH_FINANCIAL_CUSTODY_GENERATION", "1");
  expect(financialCustody).toThrow();
  vi.stubEnv("NOSTRMASH_FINANCIAL_CUSTODY_DIGEST", "c".repeat(64));
  vi.stubEnv("NOSTRMASH_FINANCIAL_CUSTODY_DATABASE_URL", "postgres://fixture");
  const custody = financialCustody();
  if (!custody) throw new Error("expected scoped writer");
  const tx = { $executeRaw: vi.fn() };
  query.mockResolvedValueOnce({ rows: [{ receipt: null }] });
  await expect(
    protectFinancialNotes(tx, custody, [note, note])
  ).rejects.toThrow("refused");
  expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("reserve_producer_reference"),
    ["1", "c".repeat(64), [expect.any(Buffer)], [note]]
  );
  await expect(
    protectFinancialNotes(tx, custody, ["malformed"])
  ).rejects.toThrow("Invalid");
});

const tx = vi.hoisted(() => ({
  $executeRaw: vi.fn(),
  contest: { update: vi.fn() },
  contestWinner: { findMany: vi.fn() },
  giveaway: { update: vi.fn() },
  post: { findFirst: vi.fn() },
}));
const commit = vi.hoisted(() => vi.fn());
vi.mock("~/lib/prisma.server", () => ({
  prisma: {
    $transaction: async (
      run: (client: typeof tx) => Promise<unknown>,
      options: { isolationLevel: string }
    ) => {
      expect(options.isolationLevel).toBe("Serializable");
      const result = await run(tx);
      commit();
      return result;
    },
  },
}));
function enable() {
  vi.stubEnv("NOSTRMASH_FINANCIAL_CUSTODY_GENERATION", "1");
  vi.stubEnv("NOSTRMASH_FINANCIAL_CUSTODY_DIGEST", "c".repeat(64));
  vi.stubEnv("NOSTRMASH_FINANCIAL_CUSTODY_DATABASE_URL", "postgres://fixture");
}
const lock = { lockedAt: new Date(), plannedPayoutSats: 100 };
const other = "b".repeat(64);
it("commits only after protecting the contest source and positive non-alternate entries", async () => {
  enable();
  const { updateContest } =
    await import("../../../app/features/contest/repositories/contest-actions-data.server");
  tx.contest.update.mockResolvedValue({ ...lock, sourceNoteId: other });
  tx.contestWinner.findMany.mockResolvedValueOnce([]);
  await expect(updateContest("c", lock)).rejects.toThrow("Unverified");
  expect(commit).not.toHaveBeenCalled();
  tx.contestWinner.findMany.mockResolvedValue([
    { entry: { entryEventId: note } },
  ]);
  query.mockResolvedValueOnce({ rows: [{ receipt: "1" }, { receipt: "2" }] });
  await updateContest("c", lock);
  expect(tx.contestWinner.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { contestId: "c", isAlternate: false, rewardSats: { gt: 0 } },
    })
  );
  expect((query.mock.calls[0]?.[1] as unknown[])[3]).toEqual([note, other]);
  expect(query).toHaveBeenCalledBefore(commit);
});
it("checks owned giveaway source and rolls back a rejected remote hold", async () => {
  enable();
  const { updateGiveaway } =
    await import("../../../app/features/giveaway/repositories/giveaway-actions-data.server");
  const row = {
    ...lock,
    userId: "u",
    scopeType: "SINGLE_POST",
    winnerSnapshot: [{ qualifyingActions: [{ kind: 1, eventId: other }] }],
  };
  tx.giveaway.update
    .mockResolvedValueOnce(row)
    .mockResolvedValue({ ...row, scopeReference: { postId: "p" } });
  await expect(updateGiveaway("g", lock)).rejects.toThrow(
    "Missing giveaway source"
  );
  tx.post.findFirst.mockResolvedValue({
    nostrEventId: note,
    signedEvent: null,
  });
  query.mockResolvedValueOnce({ rows: [] });
  await expect(updateGiveaway("g", lock)).rejects.toThrow("refused");
  expect(commit).not.toHaveBeenCalled();
  expect(tx.post.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id: "p", userId: "u" } })
  );
  query.mockResolvedValueOnce({ rows: [{ receipt: "1" }, { receipt: "2" }] });
  await updateGiveaway("g", lock);
  expect(commit).toHaveBeenCalledTimes(1);
  expect((query.mock.calls[1]?.[1] as unknown[])[3]).toEqual([note, other]);
});
it("checks a local signed post against the publication ID", async () => {
  const { finalizeEvent, generateSecretKey } = await import("nostr-tools");
  const signedEvent = finalizeEvent(
    { kind: 1, content: "", tags: [], created_at: 123 },
    generateSecretKey()
  );
  expect(
    exactPostSource("p", { signedEvent, nostrEventId: signedEvent.id })
  ).toBe(signedEvent.id);
  expect(() =>
    exactPostSource("p", { signedEvent, nostrEventId: other })
  ).toThrow("Unverified");
});
