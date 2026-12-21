/**
 * Giveaway actions data access. All prisma usage for giveaway CRUD/lifecycle confined here.
 */
import {
  type Giveaway,
  Prisma,
} from "~/features/giveaway/data/giveaway-prisma-types.server";
import { GIVEAWAY_RELATIONSHIP_JOB } from "~/infra/outbox/outbox.server";
import {
  financialCustody,
  protectGiveawayObligation,
} from "~/lib/nostrmash-financial-custody.server";
import { prisma } from "~/lib/prisma.server";

export async function findGiveawayByIdAndUser(
  id: string,
  userId: string
): Promise<Giveaway | null> {
  return prisma.giveaway.findFirst({
    where: { id, userId },
  });
}

export async function createGiveaway(
  userId: string,
  data: Prisma.GiveawayCreateInput
): Promise<Giveaway> {
  return prisma.giveaway.create({ data });
}

export async function updateGiveaway(
  giveawayId: string,
  data: Prisma.GiveawayUpdateInput
): Promise<Giveaway> {
  const custody = data.lockedAt && financialCustody();
  if (custody)
    return prisma.$transaction(
      async (tx) => {
        const row = await tx.giveaway.update({
          where: { id: giveawayId },
          data,
        });
        if (row.lockedAt && (row.plannedPayoutSats ?? 0) > 0) {
          await protectGiveawayObligation(tx, custody, row);
        }
        return row;
      },
      { isolationLevel: "Serializable" }
    );
  return prisma.giveaway.update({
    where: { id: giveawayId },
    data,
  });
}

export async function deleteGiveawayById(
  giveawayId: string
): Promise<Giveaway> {
  return prisma.giveaway.delete({
    where: { id: giveawayId },
  });
}

export async function listGiveawaysByUser(
  userId: string,
  options?: { status?: Giveaway["status"] }
): Promise<Giveaway[]> {
  return prisma.giveaway.findMany({
    where: {
      userId,
      ...(options?.status !== undefined && { status: options.status }),
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function readGiveawayRelationshipCheckpoint(
  giveaway: Pick<Giveaway, "id" | "userId" | "updatedAt" | "status">
) {
  const rows = await prisma.$queryRaw<
    Array<{ checkpoint: unknown; jobStopped: boolean }>
  >`
    SELECT g."relationshipCheckpoint" AS checkpoint, j."deadLetteredAt" IS NOT NULL AS "jobStopped"
    FROM "Giveaway" g
    LEFT JOIN "OutboxEvent" j ON j."idempotencyKey" = 'giveaway-relationship-' || g.id
    WHERE g.id = ${giveaway.id} AND g."userId" = ${giveaway.userId}
      AND g."updatedAt" = ${giveaway.updatedAt}
      AND g.status::text = ${giveaway.status}
      AND g.status IN ('DRAFT', 'PREVIEWED')
  `;
  return rows[0];
}

/** Compare both workflow and checkpoint revisions without holding a lock
 * during NostrMash network I/O. Keep checkpoint writes off the public row
 * revision used to check the preview and finalization. */
type GiveawayCheckpointRow = Pick<
  Giveaway,
  "id" | "userId" | "updatedAt" | "status"
>;

export async function findGiveawayForRelationshipWork(id: string) {
  return prisma.giveaway.findFirst({
    where: { id, status: { in: ["DRAFT", "PREVIEWED"] } },
    select: { id: true, userId: true, status: true, updatedAt: true },
  });
}

export async function saveGiveawayRelationshipCheckpoint(
  giveaway: GiveawayCheckpointRow,
  revision: string,
  checkpoint: object | null,
  options?: { schedule?: boolean; claim?: { eventId: string; lockId: string } }
) {
  function writeCheckpoint(tx: Pick<Prisma.TransactionClient, "$executeRaw">) {
    return tx.$executeRaw`
      UPDATE "Giveaway" SET "relationshipCheckpoint" = ${checkpoint === null ? null : JSON.stringify(checkpoint)}::jsonb
      WHERE id = ${giveaway.id} AND "userId" = ${giveaway.userId}
        AND "updatedAt" = ${giveaway.updatedAt}
        AND status::text = ${giveaway.status}
        AND status IN ('DRAFT', 'PREVIEWED')
        AND COALESCE("relationshipCheckpoint"->>'revision', '') = ${revision}
    `;
  }
  if (!options?.schedule && !options?.claim)
    return (await writeCheckpoint(prisma)) === 1;
  try {
    return await prisma.$transaction(async (tx) => {
      if ((await writeCheckpoint(tx)) !== 1) return false;
      if (options.claim) {
        const { eventId, lockId } = options.claim;
        // Match the foreground row lock order. Abort the checkpoint write
        // if a restarted attempt replaced this worker's claim. Prisma stores
        // lease timestamps in UTC without a time zone.
        const claim = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "OutboxEvent"
          WHERE id = ${eventId} AND "processingLockId" = ${lockId}
            AND "processingLockExpiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')
            AND "processedAt" IS NULL AND "deadLetteredAt" IS NULL
          FOR UPDATE
        `;
        if (claim.length !== 1) throw new ExpiredGiveawayWorkClaim();
      }
      if (!options.schedule) return true;
      const idempotencyKey = `giveaway-relationship-${giveaway.id}`;
      const payload = {};
      await tx.outboxEvent.upsert({
        where: { idempotencyKey },
        create: {
          eventType: GIVEAWAY_RELATIONSHIP_JOB,
          aggregateType: "Giveaway",
          aggregateId: giveaway.id,
          payload,
          idempotencyKey,
          scheduledFor: new Date(),
        },
        update: {
          payload,
          attempts: 0,
          scheduledFor: new Date(),
          processedAt: null,
          deadLetteredAt: null,
          nextAttemptAt: null,
          processingError: null,
          lastError: null,
          lastAttemptAt: null,
          processingLockId: null,
          processingLockExpiresAt: null,
        },
      });
      return true;
    });
  } catch (error) {
    if (error instanceof ExpiredGiveawayWorkClaim) return false;
    throw error;
  }
}

class ExpiredGiveawayWorkClaim extends Error {}

export async function updateGiveawayIfUnchanged(
  giveaway: Pick<
    Giveaway,
    | "id"
    | "userId"
    | "updatedAt"
    | "status"
    | "winnerSnapshot"
    | "lastPreviewMeta"
  >,
  data: Prisma.GiveawayUpdateManyMutationInput,
  decisionDeadline?: number
) {
  function expectedJSON(value: Prisma.JsonValue) {
    return value === null ? Prisma.AnyNull : (value as Prisma.InputJsonValue);
  }
  const where: Prisma.GiveawayWhereInput = {
    id: giveaway.id,
    userId: giveaway.userId,
    updatedAt: giveaway.updatedAt,
    status: giveaway.status,
    winnerSnapshot: { equals: expectedJSON(giveaway.winnerSnapshot) },
    lastPreviewMeta: { equals: expectedJSON(giveaway.lastPreviewMeta) },
  };
  // A positive payout must reserve its sources even without a relationship
  // filter. Only ordinary preview updates can take the single-statement path.
  const custody = data.lockedAt ? financialCustody() : null;
  if (decisionDeadline === undefined && !data.lockedAt) {
    const result = await prisma.giveaway.updateMany({ where, data });
    return result.count === 1;
  }
  try {
    return await prisma.$transaction(
      async (tx) => {
        if (
          decisionDeadline !== undefined &&
          performance.now() >= decisionDeadline
        )
          return false;
        await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
        const result = await tx.giveaway.updateMany({ where, data });
        if (result.count !== 1) return false;
        if (custody) {
          const locked = await tx.giveaway.findUniqueOrThrow({
            where: { id: giveaway.id },
          });
          if (locked.lockedAt && (locked.plannedPayoutSats ?? 0) > 0) {
            await protectGiveawayObligation(tx, custody, locked);
          }
        }
        await tx.$executeRaw`
        UPDATE "Giveaway" SET "relationshipCheckpoint" = NULL
        WHERE id = ${giveaway.id}
      `;
        if (
          decisionDeadline !== undefined &&
          performance.now() >= decisionDeadline
        )
          throw new ExpiredGiveawayDecision();
        return true;
      },
      { isolationLevel: "Serializable", maxWait: 1000, timeout: 3000 }
    );
  } catch (error) {
    if (
      error instanceof ExpiredGiveawayDecision ||
      (error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2028" ||
          error.code === "P2034" ||
          (error.code === "P2010" && error.meta?.["code"] === "55P03")))
    )
      return false;
    throw error;
  }
}

class ExpiredGiveawayDecision extends Error {}
