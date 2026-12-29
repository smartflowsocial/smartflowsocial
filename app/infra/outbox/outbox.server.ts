/**
 * Outbox Pattern Implementation
 *
 * Provides transactional outbox pattern for reliable job enqueueing.
 * Ensures that domain changes and job enqueueing are atomic.
 */

import { randomUUID } from "node:crypto";

import type { OutboxEvent, Prisma } from "@prisma/client";

import type { SignedEvent } from "~/features/nostr/types";
import { prisma } from "~/lib/prisma.server";

// A dedicated eligibility lane consumes these non-publishing jobs.
export const GIVEAWAY_RELATIONSHIP_JOB = "GIVEAWAY_RELATIONSHIP_VERIFY";

export const POST_RETENTION_JOB = "NOSTRMASH_POST_RETENTION";

export type OutboxEventType =
  | typeof POST_RETENTION_JOB
  | "FINALIZE_NOSTR_PUBLICATION"
  | "POST_SCHEDULED"
  | "LONGFORM_SCHEDULED"
  | "POST_CANCELLED"
  | "LONGFORM_CANCELLED"
  | "BROADCAST_DISPATCH_REQUESTED"
  // Nostr relay side-effects
  | "POST_DELETE_REQUESTED"
  | "LONGFORM_DELETE_REQUESTED"
  // Read model events
  | "POST_CREATED"
  | "POST_UPDATED"
  | "POST_PUBLISHED"
  | "POST_DELETED"
  | "LONGFORM_CREATED"
  | "LONGFORM_UPDATED"
  | "LONGFORM_PUBLISHED"
  | "LONGFORM_DELETED";

export interface PostScheduledPayload {
  postId: string;
  userId: string;
  signedEvent: SignedEvent;
  scheduledFor: number; // Unix timestamp in seconds
  schemaVersion: string;
  correlationId?: string; // For request tracking
}

export interface LongFormPostScheduledPayload {
  postId: string;
  userId: string;
  signedEvent: SignedEvent;
  scheduledFor: number;
  schemaVersion: string;
  correlationId?: string; // For request tracking
}

export interface PostDeleteRequestedPayload {
  postId: string;
  userId: string;
  originalEventId: string;
  originalEventPubkey: string;
  reason?: string;
  schemaVersion: string;
  correlationId?: string;
}

export interface LongFormDeleteRequestedPayload {
  postId: string;
  userId: string;
  aCoordinate: string;
  originalEventId?: string;
  originalEventPubkey: string;
  reason?: string;
  schemaVersion: string;
  correlationId?: string;
}

export type PostRetentionPayload =
  | { userId: string; scope: "creator"; eventId: string }
  | { userId: string; scope: "references"; article: boolean };

export interface PublicationFinalizationPayload {
  userId: string;
  article: boolean;
  eventId: string;
  attemptId: string;
}

export type OutboxPayload =
  | PostRetentionPayload
  | PublicationFinalizationPayload
  | PostScheduledPayload
  | LongFormPostScheduledPayload
  | PostDeleteRequestedPayload
  | LongFormDeleteRequestedPayload
  | {
      postId: string;
      userId: string;
      correlationId?: string;
    };

export interface OutboxProcessingLock {
  lockId: string;
  expiresAt: Date;
}

export const DEFAULT_OUTBOX_LOCK_TTL_MS = 30_000;

/**
 * Create an outbox event within a transaction
 * Use this within prisma.$transaction() to ensure atomicity
 */
export async function createOutboxEvent(
  eventType: OutboxEventType,
  aggregateId: string,
  aggregateType: "Post" | "LongFormPost",
  payload: OutboxPayload,
  scheduledFor?: Date,
  idempotencyKey?: string,
  correlationId?: string
) {
  return prisma.outboxEvent.create({
    data: {
      eventType,
      aggregateId,
      aggregateType,
      payload: payload as unknown as Prisma.InputJsonValue,
      scheduledFor,
      idempotencyKey,
      correlationId,
    },
  });
}

/**
 * Create an outbox event within an existing transaction
 */
export async function createOutboxEventInTransaction(
  tx: {
    outboxEvent: {
      create(args: {
        data: Prisma.OutboxEventCreateInput;
      }): Promise<OutboxEvent>;
    };
  },
  eventType: OutboxEventType,
  aggregateId: string,
  aggregateType: "Post" | "LongFormPost",
  payload: OutboxPayload,
  scheduledFor?: Date,
  idempotencyKey?: string,
  correlationId?: string
) {
  return tx.outboxEvent.create({
    data: {
      eventType,
      aggregateId,
      aggregateType,
      payload: payload as unknown as Prisma.InputJsonValue,
      scheduledFor,
      idempotencyKey,
      correlationId,
    },
  });
}

/** Restore only items an older worker parked during an overlapping rollout or rollback. */
export async function restorePublicationOutboxWork() {
  await prisma.outboxEvent.updateMany({
    where: {
      processedAt: null,
      deadLetteredAt: { not: null },
      eventType: { in: [POST_RETENTION_JOB, "FINALIZE_NOSTR_PUBLICATION"] },
      lastError: {
        in: [
          "Unknown event type: " + POST_RETENTION_JOB,
          "Unknown event type: FINALIZE_NOSTR_PUBLICATION",
        ],
      },
    },
    data: {
      deadLetteredAt: null,
      nextAttemptAt: null,
      lastError: null,
      processingError: null,
      attempts: 0,
    },
  });
}

/**
 * Get unprocessed outbox events
 */
export async function getUnprocessedOutboxEvents(
  limit = 50,
  now: Date = new Date(),
  options?: {
    correlationId?: string;
    giveawayRelationships?: boolean;
    postRetention?: boolean;
  }
) {
  return prisma.outboxEvent.findMany({
    where: {
      ...(options?.correlationId
        ? { correlationId: options.correlationId }
        : {}),
      eventType: options?.giveawayRelationships
        ? GIVEAWAY_RELATIONSHIP_JOB
        : options?.postRetention
          ? POST_RETENTION_JOB
          : { notIn: [GIVEAWAY_RELATIONSHIP_JOB, POST_RETENTION_JOB] },
      processedAt: null,
      deadLetteredAt: null,
      OR: [{ scheduledFor: null }, { scheduledFor: { lte: now } }],
      AND: [
        {
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        },
        {
          OR: [
            { processingLockExpiresAt: null },
            { processingLockExpiresAt: { lt: now } },
          ],
        },
      ],
    },
    take: limit,
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Claim an outbox event for processing (DB-backed lock).
 *
 * Returns a lock token that must be provided to finalize processing.
 */
export async function claimOutboxEvent(input: {
  eventId: string;
  ttlMs?: number;
  now?: Date;
}): Promise<OutboxProcessingLock | null> {
  const now = input.now ?? new Date();
  const ttlMs = input.ttlMs ?? DEFAULT_OUTBOX_LOCK_TTL_MS;
  const lockId = randomUUID();
  const expiresAt = new Date(now.getTime() + ttlMs);

  const updated = await prisma.outboxEvent.updateMany({
    where: {
      id: input.eventId,
      processedAt: null,
      deadLetteredAt: null,
      OR: [{ scheduledFor: null }, { scheduledFor: { lte: now } }],
      AND: [
        {
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        },
        {
          OR: [
            { processingLockExpiresAt: null },
            { processingLockExpiresAt: { lt: now } },
          ],
        },
      ],
    },
    data: {
      processingLockId: lockId,
      processingLockExpiresAt: expiresAt,
    },
  });

  if (updated.count !== 1) return null;
  return { lockId, expiresAt };
}

/**
 * Extend an existing outbox processing lock.
 * Returns the refreshed lock details when successful, otherwise null.
 */
export async function extendOutboxEventLock(input: {
  eventId: string;
  lockId: string;
  ttlMs?: number;
  now?: Date;
}): Promise<OutboxProcessingLock | null> {
  const now = input.now ?? new Date();
  const ttlMs = input.ttlMs ?? DEFAULT_OUTBOX_LOCK_TTL_MS;
  const expiresAt = new Date(now.getTime() + ttlMs);
  const updated = await prisma.outboxEvent.updateMany({
    where: {
      id: input.eventId,
      processingLockId: input.lockId,
      processedAt: null,
      deadLetteredAt: null,
    },
    data: {
      processingLockExpiresAt: expiresAt,
    },
  });
  if (updated.count !== 1) return null;
  return { lockId: input.lockId, expiresAt };
}

export async function markOutboxEventSucceeded(input: {
  eventId: string;
  lockId: string;
  now?: Date;
}): Promise<boolean> {
  const now = input.now ?? new Date();
  const updated = await prisma.outboxEvent.updateMany({
    where: {
      id: input.eventId,
      processingLockId: input.lockId,
    },
    data: {
      processedAt: now,
      processingError: null,
      lastError: null,
      nextAttemptAt: null,
      deadLetteredAt: null,
      processingLockId: null,
      processingLockExpiresAt: null,
    },
  });
  return updated.count === 1;
}

export async function markOutboxEventFailed(input: {
  eventId: string;
  lockId: string;
  errorMessage: string;
  nextAttemptAt: Date;
  now?: Date;
}): Promise<boolean> {
  const now = input.now ?? new Date();
  const updated = await prisma.outboxEvent.updateMany({
    where: {
      id: input.eventId,
      processingLockId: input.lockId,
      processedAt: null,
      deadLetteredAt: null,
    },
    data: {
      attempts: { increment: 1 },
      lastAttemptAt: now,
      nextAttemptAt: input.nextAttemptAt,
      lastError: input.errorMessage,
      // Keep legacy field aligned for backward compatibility / dashboards.
      processingError: input.errorMessage,
      processingLockId: null,
      processingLockExpiresAt: null,
    },
  });
  return updated.count === 1;
}

export async function deadLetterOutboxEvent(input: {
  eventId: string;
  lockId: string;
  errorMessage: string;
  now?: Date;
}): Promise<boolean> {
  const now = input.now ?? new Date();
  const updated = await prisma.outboxEvent.updateMany({
    where: {
      id: input.eventId,
      processingLockId: input.lockId,
      processedAt: null,
    },
    data: {
      attempts: { increment: 1 },
      deadLetteredAt: now,
      lastAttemptAt: now,
      lastError: input.errorMessage,
      processingError: input.errorMessage,
      nextAttemptAt: null,
      processingLockId: null,
      processingLockExpiresAt: null,
    },
  });
  return updated.count === 1;
}

export async function getOutboxBacklogCounts(now: Date = new Date()): Promise<{
  pending: number;
  ready: number;
  deadLettered: number;
}> {
  const [pending, ready, deadLettered] = await Promise.all([
    prisma.outboxEvent.count({
      where: { processedAt: null, deadLetteredAt: null },
    }),
    prisma.outboxEvent.count({
      where: {
        processedAt: null,
        deadLetteredAt: null,
        OR: [{ scheduledFor: null }, { scheduledFor: { lte: now } }],
        AND: [
          { OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
          {
            OR: [
              { processingLockExpiresAt: null },
              { processingLockExpiresAt: { lt: now } },
            ],
          },
        ],
      },
    }),
    prisma.outboxEvent.count({
      where: { deadLetteredAt: { not: null } },
    }),
  ]);

  return { pending, ready, deadLettered };
}

export async function getOldestReadyOutboxAgeSeconds(
  now: Date = new Date()
): Promise<number> {
  const oldestReady = await prisma.outboxEvent.findFirst({
    where: {
      processedAt: null,
      deadLetteredAt: null,
      OR: [{ scheduledFor: null }, { scheduledFor: { lte: now } }],
      AND: [
        { OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        {
          OR: [
            { processingLockExpiresAt: null },
            { processingLockExpiresAt: { lt: now } },
          ],
        },
      ],
    },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  if (!oldestReady) return 0;
  return Math.max(0, (now.getTime() - oldestReady.createdAt.getTime()) / 1000);
}

export async function getDeadLetteredOutboxEvents(limit = 50) {
  return prisma.outboxEvent.findMany({
    where: { deadLetteredAt: { not: null } },
    orderBy: { deadLetteredAt: "desc" },
    take: limit,
  });
}

export async function replayDeadLetteredOutboxEvent(eventId: string) {
  const updated = await prisma.outboxEvent.updateMany({
    where: {
      id: eventId,
      deadLetteredAt: { not: null },
      processedAt: null,
    },
    data: {
      deadLetteredAt: null,
      attempts: 0,
      lastError: null,
      nextAttemptAt: null,
      processingLockId: null,
      processingLockExpiresAt: null,
    },
  });
  return updated.count === 1;
}

/** Reschedule progress under the current claim without recording a failure. */
export async function deferOutboxEvent(input: {
  eventId: string;
  lockId: string;
  nextAttemptAt: Date;
}): Promise<boolean> {
  const result = await prisma.outboxEvent.updateMany({
    where: {
      id: input.eventId,
      processingLockId: input.lockId,
      processedAt: null,
      deadLetteredAt: null,
    },
    data: {
      nextAttemptAt: input.nextAttemptAt,
      processingLockId: null,
      processingLockExpiresAt: null,
    },
  });
  return result.count === 1;
}

export async function removeFinishedGiveawayRelationshipJob(input: {
  eventId: string;
  lockId: string;
}): Promise<void> {
  await prisma.outboxEvent.deleteMany({
    where: {
      id: input.eventId,
      eventType: GIVEAWAY_RELATIONSHIP_JOB,
      processingLockId: input.lockId,
    },
  });
}
