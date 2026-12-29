import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createLongFormPost,
  updateLongFormPost,
} from "~/features/posts/data/longformpost.commands.server";
import {
  createPost,
  reschedulePost,
  updatePost,
} from "~/features/posts/data/post.commands.server";
import { updateQueueType } from "~/features/user/repositories/queue-types-data.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

describe.runIf(
  !!explicitTestDatabaseUrl(process.env) &&
    process.env["SKIP_DATABASE_TESTS"] !== "true"
)("post association ownership", () => {
  const accountIds: string[] = [];
  let userId: string;
  let ownedQueue: string;
  let ownedPreset: string;
  let foreignQueue: string;
  let foreignPreset: string;

  async function createAccount() {
    const user = await prisma.user.create({
      data: { npub: `association-fixture-${crypto.randomUUID()}` },
    });
    accountIds.push(user.id);
    const preset = await prisma.hashTagPreset.create({
      data: { userId: user.id, name: "Fixture preset", tags: "fixture" },
    });
    const queue = await updateQueueType(user.id, {
      name: "Fixture queue",
      scheduleType: "INTERVAL",
      scheduleConfig: {},
      hashTagPresetId: preset.id,
    });
    return { userId: user.id, queueId: queue.id, presetId: preset.id };
  }

  beforeAll(async () => {
    const owner = await createAccount();
    const other = await createAccount();
    userId = owner.userId;
    ownedQueue = owner.queueId;
    ownedPreset = owner.presetId;
    foreignQueue = other.queueId;
    foreignPreset = other.presetId;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: accountIds } } });
  });

  it("limits both post creation and later rescheduling to account-owned relations", async () => {
    const input = {
      userId,
      content: "Account-owned fixture",
      fileUrl: [],
      tags: [],
      postType: "TEXT" as const,
    };
    await expect(
      createPost({ ...input, queueTypeId: foreignQueue })
    ).rejects.toThrow();
    await expect(
      createPost({ ...input, hashTagPresetId: foreignPreset })
    ).rejects.toThrow();

    const post = await createPost({
      ...input,
      queueTypeId: ownedQueue,
      hashTagPresetId: ownedPreset,
    });
    expect(post).toMatchObject({
      queueTypeId: ownedQueue,
      hashTagPresetId: ownedPreset,
    });

    await expect(
      reschedulePost({
        id: post.id,
        userId,
        scheduledAtUtc: Math.floor(Date.now() / 1000) + 3600,
        overrideQueue: false,
        queueTypeId: foreignQueue,
      })
    ).rejects.toThrow();
    await expect(
      updatePost({ id: post.id, userId, data: { queueTypeId: foreignQueue } })
    ).rejects.toThrow();
    await expect(
      updatePost({
        id: post.id,
        userId,
        data: { hashTagPresetId: foreignPreset },
      })
    ).rejects.toThrow();

    expect(
      await prisma.post.findUnique({ where: { id: post.id } })
    ).toMatchObject({
      queueTypeId: ownedQueue,
      hashTagPresetId: ownedPreset,
      scheduledAtUtc: null,
    });
  });

  it("keeps long-form posts and queue configuration within their owning account", async () => {
    const input = {
      userId,
      title: "Fixture title",
      content: "Fixture content",
    };
    await expect(
      createLongFormPost({ ...input, queueTypeId: foreignQueue })
    ).rejects.toThrow();
    await expect(
      createLongFormPost({ ...input, hashTagPresetId: foreignPreset })
    ).rejects.toThrow();
    const post = await createLongFormPost({
      ...input,
      queueTypeId: ownedQueue,
      hashTagPresetId: ownedPreset,
    });
    expect(post).toMatchObject({
      queueTypeId: ownedQueue,
      hashTagPresetId: ownedPreset,
    });

    await expect(
      updateLongFormPost({ id: post.id, userId, queueTypeId: foreignQueue })
    ).rejects.toThrow();
    await expect(
      updateQueueType(userId, {
        id: ownedQueue,
        name: "Changed fixture queue",
        scheduleType: "INTERVAL",
        scheduleConfig: {},
        hashTagPresetId: foreignPreset,
      })
    ).rejects.toThrow();
    expect(
      await prisma.longFormPost.findUnique({ where: { id: post.id } })
    ).toMatchObject({
      queueTypeId: ownedQueue,
      hashTagPresetId: ownedPreset,
    });
    expect(
      await prisma.queueType.findUnique({ where: { id: ownedQueue } })
    ).toMatchObject({
      name: "Fixture queue",
      hashTagPresetId: ownedPreset,
    });
  });
});
