import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, tx } = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    user: { count: vi.fn(), updateMany: vi.fn() },
  };
  return {
    tx,
    db: {
      $transaction: vi.fn((run: (client: typeof tx) => Promise<boolean>) =>
        run(tx)
      ),
      user: { update: vi.fn() },
    },
  };
});

vi.mock("~/lib/prisma.server", () => ({ prisma: db }));

import { updateUserAcceptChildLink } from "~/features/user/repositories/parent-child-data.server";

describe("linked-account acceptance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.$queryRaw.mockResolvedValue([{ npub: "parent" }]);
    tx.user.count.mockResolvedValue(0);
    tx.user.updateMany.mockResolvedValue({ count: 1 });
  });

  it("counts the parent and accepts a pending child within the cap", async () => {
    await expect(
      updateUserAcceptChildLink("child", "parent", ["another"], 2)
    ).resolves.toBe(true);
    expect(tx.user.count).toHaveBeenCalledWith({
      where: { parentNpub: "parent" },
    });
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: {
        npub: "child",
        parentNpub: null,
        pendingParentRequests: { has: "parent" },
      },
      data: {
        parentNpub: "parent",
        isChild: true,
        pendingParentRequests: ["another"],
      },
    });
  });

  it("skips the write when the parent is missing or the cap is reached", async () => {
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      updateUserAcceptChildLink("child", "parent", [], 2)
    ).resolves.toBe(false);
    tx.user.count.mockResolvedValueOnce(1);
    await expect(
      updateUserAcceptChildLink("child", "parent", [], 2)
    ).resolves.toBe(false);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it("fails safely when another request already handled the child", async () => {
    tx.user.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      updateUserAcceptChildLink("child", "parent", [], 2)
    ).resolves.toBe(false);
  });

  it("keeps the existing unconditional update when no cap applies", async () => {
    await expect(
      updateUserAcceptChildLink("child", "parent", [], null)
    ).resolves.toBe(true);
    expect(db.user.update).toHaveBeenCalledOnce();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
