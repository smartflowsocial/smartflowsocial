import { expect, it, vi } from "vitest";

const data = vi.hoisted(() => {
  const table = () => ({
    findMany: vi.fn().mockResolvedValue([{ id: "expired-fixture" }]),
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
  });
  return {
    loginChallenge: table(),
    session: table(),
    mediaUploadIntent: table(),
    $transaction: vi.fn((operations: Array<Promise<{ count: number }>>) =>
      Promise.all(operations)
    ),
  };
});
vi.mock("~/lib/prisma.server", () => ({ prisma: data }));

import { purgeExpiredAccessData } from "~/features/user/data/expired-access-data.server";

it("limits cleanup to expired IDs and rechecks expiry at mutation time", async () => {
  const cutoff = new Date("2026-12-22T00:00:00Z");
  const counts = await purgeExpiredAccessData(new Date("2026-12-29T00:00:00Z"));
  expect(counts).toEqual({ challenges: 1, sessions: 1, uploadIntents: 1 });
  for (const table of [
    data.loginChallenge,
    data.session,
    data.mediaUploadIntent,
  ]) {
    expect(table.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { expiresAt: { lt: cutoff } },
        take: 1000,
      })
    );
    expect(table.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: cutoff }, id: { in: ["expired-fixture"] } },
    });
  }
});
