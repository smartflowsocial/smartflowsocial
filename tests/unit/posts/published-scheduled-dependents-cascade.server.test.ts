import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  cascadeDeleteScheduledDependentsForSourcePost,
  findOwnedPublishedDeletionTargets,
} from "~/features/posts/repositories/published-scheduled-dependents-cascade.server";

const { prisma, cancelPostJob } = vi.hoisted(() => ({
  prisma: {
    post: { findMany: vi.fn(), deleteMany: vi.fn() },
    longFormPost: { findMany: vi.fn() },
  },
  cancelPostJob: vi.fn<(id: string) => Promise<void>>(),
}));

vi.mock("~/lib/prisma.server", () => ({ prisma }));
vi.mock("~/infra/queue/queue-operations.server", () => ({ cancelPostJob }));

beforeEach(() => vi.resetAllMocks());

describe("published post deletion repository", () => {
  it("returns typed targets from ownership-scoped queries", async () => {
    prisma.post.findMany.mockResolvedValue([{ id: "shared-id" }]);
    prisma.longFormPost.findMany.mockResolvedValue([{ id: "shared-id" }]);

    await expect(
      findOwnedPublishedDeletionTargets(
        [
          { id: "shared-id", type: "post" },
          { id: "not-owned", type: "post" },
          { id: "shared-id", type: "longform" },
        ],
        "owner"
      )
    ).resolves.toEqual(new Set(["post:shared-id", "longform:shared-id"]));
    expect(prisma.post.findMany).toHaveBeenCalledExactlyOnceWith({
      where: { userId: "owner", id: { in: ["shared-id", "not-owned"] } },
      select: { id: true },
    });
    expect(prisma.longFormPost.findMany).toHaveBeenCalledExactlyOnceWith({
      where: { userId: "owner", id: { in: ["shared-id"] } },
      select: { id: true },
    });
  });

  it("skips deletion and queue cancellation when nothing references the source", async () => {
    prisma.post.findMany.mockResolvedValue([]);

    await cascadeDeleteScheduledDependentsForSourcePost("source", "owner");

    expect(prisma.post.deleteMany).not.toHaveBeenCalled();
    expect(cancelPostJob).not.toHaveBeenCalled();
  });

  it("waits for the later queue cancellation after an earlier cancellation fails", async () => {
    prisma.post.findMany.mockResolvedValue([{ id: "quote" }, { id: "repost" }]);
    prisma.post.deleteMany.mockResolvedValue({ count: 2 });
    let finishCancellation!: () => void;
    const cancellation = new Promise<void>((resolve) => {
      finishCancellation = resolve;
    });
    cancelPostJob
      .mockRejectedValueOnce(new Error("queue refused cancellation"))
      .mockReturnValueOnce(cancellation);

    const settled = vi.fn();
    const result = cascadeDeleteScheduledDependentsForSourcePost(
      "source",
      "owner"
    ).finally(settled);
    const rejection = expect(result).rejects.toThrow(
      "queue refused cancellation"
    );
    await vi.waitFor(() => expect(cancelPostJob).toHaveBeenCalledTimes(2));
    expect(settled).not.toHaveBeenCalled();
    expect(prisma.post.findMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        userId: "owner",
        currentState: "SCHEDULED",
        OR: [{ repostOfPostId: "source" }, { quoteOfPostId: "source" }],
      },
      select: { id: true },
    });
    expect(prisma.post.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { userId: "owner", id: { in: ["quote", "repost"] } },
    });
    finishCancellation();
    await rejection;
  });
});
