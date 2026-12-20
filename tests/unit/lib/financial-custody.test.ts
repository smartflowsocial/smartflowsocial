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
