/**
 * Giveaway actions data access. All prisma usage for giveaway CRUD/lifecycle confined here.
 */
import type {
  Prisma,
  Giveaway,
} from "~/features/giveaway/data/giveaway-prisma-types.server";
import {
  financialCustody,
  protectFinancialNotes,
  qualifyingNotes,
  exactPostSource,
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
          const ids = qualifyingNotes(row.winnerSnapshot);
          if (row.scopeType === "SINGLE_POST") {
            const ref = row.scopeReference;
            const postId =
              ref &&
              typeof ref === "object" &&
              !Array.isArray(ref) &&
              ref["postId"];
            if (typeof postId !== "string" || !postId)
              throw new Error("Missing giveaway source");
            const post = await tx.post.findFirst({
              where: { id: postId, userId: row.userId },
              select: { nostrEventId: true, signedEvent: true },
            });
            ids.push(exactPostSource(postId, post));
          }
          await protectFinancialNotes(tx, custody, ids);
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
