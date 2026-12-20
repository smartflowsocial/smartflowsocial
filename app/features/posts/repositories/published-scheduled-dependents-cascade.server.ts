/**
 * Deletes scheduled reposts/quotes that depend on a published source post.
 * Prisma access is confined to repositories per feature import rules.
 */

import { cancelPostJob } from "~/infra/queue/queue-operations.server";
import { prisma } from "~/lib/prisma.server";

import {
  publishedDeleteKey,
  type PublishedDeleteItem,
} from "../published-delete-result";

export async function findOwnedPublishedDeletionTargets(
  items: PublishedDeleteItem[],
  userId: string
) {
  const postIds = items
    .filter(({ type }) => type === "post")
    .map(({ id }) => id);
  const articleIds = items
    .filter(({ type }) => type === "longform")
    .map(({ id }) => id);
  const [posts, articles] = await Promise.all([
    prisma.post.findMany({
      where: { userId, id: { in: postIds } },
      select: { id: true },
    }),
    prisma.longFormPost.findMany({
      where: { userId, id: { in: articleIds } },
      select: { id: true },
    }),
  ]);
  return new Set([
    ...posts.map(({ id }) => publishedDeleteKey({ id, type: "post" })),
    ...articles.map(({ id }) => publishedDeleteKey({ id, type: "longform" })),
  ]);
}

export async function cascadeDeleteScheduledDependentsForSourcePost(
  postId: string,
  userId: string
): Promise<void> {
  const dependents = await prisma.post.findMany({
    where: {
      userId,
      currentState: "SCHEDULED",
      OR: [{ repostOfPostId: postId }, { quoteOfPostId: postId }],
    },
    select: { id: true },
  });
  if (dependents.length === 0) return;
  const ids = dependents.map((d) => d.id);
  await prisma.post.deleteMany({ where: { id: { in: ids }, userId } });
  const cancellations = await Promise.allSettled(
    ids.map((id) => cancelPostJob(id))
  );
  const failure = cancellations.find((result) => result.status === "rejected");
  if (failure)
    throw new Error(
      `Could not confirm dependent queue cancellation: ${String(failure.reason)}`
    );
}
