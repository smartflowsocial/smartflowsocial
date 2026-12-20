/**
 * Post state machine data (transitions, current state). Prisma confined here.
 */

import {
  creatorHistoryCustodyEnabled,
  protectCreatorHistorySources,
} from "~/features/analytics/data/checkpoint-custody.server";
import { prisma } from "~/lib/prisma.server";

import {
  postReferenceCustodyEnabled,
  protectScheduledPostSources,
} from "./post-reference-custody.server";

export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export function runTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn);
}

export async function findPostCurrentState(postId: string, userId: string) {
  const post = await prisma.post.findUnique({
    where: { id: postId, userId },
    select: { currentState: true },
  });
  return post?.currentState ?? null;
}

export async function updatePostInTx(
  tx: Tx,
  postId: string,
  userId: string,
  data: Parameters<typeof prisma.post.update>[0]["data"]
) {
  const updated = await tx.post.update({
    where: { id: postId, userId },
    data,
  });
  if (
    postReferenceCustodyEnabled() &&
    (updated.currentState === "SCHEDULED" ||
      updated.currentState === "PUBLISHING" ||
      updated.currentState === "PUBLISHED")
  ) {
    await protectScheduledPostSources(tx, updated, true);
  }
  if (
    updated.currentState === "PUBLISHED" &&
    updated.nostrEventId &&
    creatorHistoryCustodyEnabled()
  ) {
    // The trigger has already applied the history reset and publication rules.
    // Only its actual kind-1 receipt establishes this creator obligation.
    const publication = await tx.analyticsQueuePublication.findUnique({
      where: { userId_eventId: { userId, eventId: updated.nostrEventId } },
      select: { eventId: true, kind: true },
    });
    if (publication?.kind === 1) {
      await protectCreatorHistorySources(tx, [publication.eventId]);
    }
  }
  return updated;
}

export async function createPostStateTransitionInTx(
  tx: Tx,
  postId: string,
  fromState: string,
  toState: string,
  reason: string
) {
  return tx.postStateTransition.create({
    data: { postId, fromState, toState, reason },
  });
}

export async function findPostStateTransitions(postId: string) {
  return prisma.postStateTransition.findMany({
    where: { postId },
    orderBy: { createdAt: "desc" },
  });
}
