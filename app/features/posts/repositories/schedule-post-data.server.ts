/**
 * Schedule post transaction. Prisma confined to feature repositories.
 */

import type { Prisma } from "~/features/posts/data/posts-prisma-types.server";
import { prisma } from "~/lib/prisma.server";

import {
  postReferenceCustodyEnabled,
  protectScheduledPostSources,
} from "./post-reference-custody.server";

export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export function runTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn);
}

export async function schedulePostInTx(
  tx: Tx,
  postId: string,
  data: {
    scheduledAtUtc: Date;
    nominalScheduledAtUtc?: Date | null;
    enqueueIdempotencyKey: string;
    signedEvent?: unknown;
  },
  fromState: string,
  toState: string,
  reason: string
): Promise<void> {
  if (postReferenceCustodyEnabled()) {
    const source = await tx.post.findUniqueOrThrow({
      where: { id: postId },
      select: {
        signedEvent: true,
        nostrEvent: true,
        replyToEventId: true,
        expectedParentEventId: true,
        quoteOfPostId: true,
        repostOfPostId: true,
      },
    });
    await protectScheduledPostSources(
      tx,
      {
        ...source,
        signedEvent:
          data.signedEvent === undefined
            ? source.signedEvent
            : data.signedEvent,
      },
      true
    );
  }
  await tx.post.update({
    where: { id: postId },
    data: {
      scheduledAtUtc: data.scheduledAtUtc,
      ...(data.nominalScheduledAtUtc != null
        ? { nominalScheduledAtUtc: data.nominalScheduledAtUtc }
        : {}),
      enqueueIdempotencyKey: data.enqueueIdempotencyKey,
      currentState: "SCHEDULED",
      signedEvent: data.signedEvent as Prisma.InputJsonValue,
    },
  });
  await tx.postStateTransition.create({
    data: {
      postId,
      fromState,
      toState,
      reason,
    },
  });
}
