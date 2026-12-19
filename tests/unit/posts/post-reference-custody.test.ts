import type { Prisma } from "@prisma/client";
import { afterEach, expect, it, vi } from "vitest";

import { protectPostReferences } from "../../../app/features/posts/repositories/post-reference-custody.server";

const query = vi.hoisted(() => vi.fn());
vi.mock("pg", () => ({
  Pool: class {
    query = query;
  },
}));

const parent = "a".repeat(64);
const reply = "b".repeat(64);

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
  vi.stubEnv("NOSTRMASH_SCHEDULED_REFERENCE_CUSTODY", "true");
  vi.stubEnv(
    "NOSTRMASH_USER_CUSTODY_DATABASE_URL",
    "postgresql://test@localhost/test"
  );
  vi.stubEnv("NOSTRMASH_USER_CUSTODY_GENERATION", "1");
  vi.stubEnv("NOSTRMASH_USER_CUSTODY_DIGEST", "c".repeat(64));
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
