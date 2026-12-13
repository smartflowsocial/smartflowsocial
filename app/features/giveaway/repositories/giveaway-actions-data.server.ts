/**
 * Giveaway actions data access. All prisma usage for giveaway CRUD/lifecycle confined here.
 */

import {
  type Giveaway,
  Prisma,
} from "~/features/giveaway/data/giveaway-prisma-types.server";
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
  const rows = await prisma.$queryRaw<Array<{ checkpoint: unknown }>>`
    SELECT "relationshipCheckpoint" AS checkpoint FROM "Giveaway"
    WHERE id = ${giveaway.id} AND "userId" = ${giveaway.userId}
      AND "updatedAt" = ${giveaway.updatedAt}
      AND status::text = ${giveaway.status}
      AND status IN ('DRAFT', 'PREVIEWED')
  `;
  return rows[0];
}

/** Compare both workflow and checkpoint revisions without holding a lock
 * during NostrMash network I/O. Keep checkpoint writes off the public row
 * revision used to check the preview and finalization. */
export async function saveGiveawayRelationshipCheckpoint(
  giveaway: Pick<Giveaway, "id" | "userId" | "updatedAt" | "status">,
  revision: string,
  checkpoint: object | null
) {
  const updated = await prisma.$executeRaw`
    UPDATE "Giveaway" SET "relationshipCheckpoint" = ${checkpoint === null ? null : JSON.stringify(checkpoint)}::jsonb
    WHERE id = ${giveaway.id} AND "userId" = ${giveaway.userId}
      AND "updatedAt" = ${giveaway.updatedAt}
      AND status::text = ${giveaway.status}
      AND status IN ('DRAFT', 'PREVIEWED')
      AND COALESCE("relationshipCheckpoint"->>'revision', '') = ${revision}
  `;
  return updated === 1;
}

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
  if (decisionDeadline === undefined) {
    const result = await prisma.giveaway.updateMany({ where, data });
    return result.count === 1;
  }
  try {
    return await prisma.$transaction(
      async (tx) => {
        if (performance.now() >= decisionDeadline) return false;
        await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
        const result = await tx.giveaway.updateMany({ where, data });
        if (result.count !== 1) return false;
        await tx.$executeRaw`
        UPDATE "Giveaway" SET "relationshipCheckpoint" = NULL
        WHERE id = ${giveaway.id}
      `;
        if (performance.now() >= decisionDeadline)
          throw new ExpiredGiveawayDecision();
        return true;
      },
      { maxWait: 1000, timeout: 3000 }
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
