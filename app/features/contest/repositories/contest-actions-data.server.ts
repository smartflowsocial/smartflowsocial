import type {
  Contest,
  Prisma,
} from "~/features/contest/data/contest-prisma-types.server";
import {
  postReferenceCustodyEnabled,
  protectContestSources,
} from "~/features/posts/repositories/post-reference-custody.server";
import {
  financialCustody,
  protectFinancialNotes,
} from "~/lib/nostrmash-financial-custody.server";
import { prisma } from "~/lib/prisma.server";

export async function findContestByIdAndUser(
  id: string,
  userId: string
): Promise<Contest | null> {
  return prisma.contest.findFirst({ where: { id, userId } });
}

export async function findContestByIdPublic(
  id: string
): Promise<Contest | null> {
  return prisma.contest.findFirst({ where: { id } });
}

export async function listContestsByUser(userId: string): Promise<Contest[]> {
  return prisma.contest.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
}

export async function listContestsByUserWithFilters(
  userId: string,
  options: {
    status?: string;
    metric?: string;
    sort?: "newest" | "ending" | "completed";
  }
): Promise<Contest[]> {
  const where: Prisma.ContestWhereInput = { userId };
  if (options.status && options.status !== "all") {
    where.status = options.status as never;
  }
  if (options.metric && options.metric !== "all") {
    where.rankingMetric = options.metric as never;
  }
  const sort = options.sort ?? "newest";
  if (sort === "ending") {
    return prisma.contest.findMany({
      where,
      orderBy: { contestEndAt: "asc" },
    });
  }
  if (sort === "completed") {
    return prisma.contest.findMany({
      where,
      orderBy: [{ completedAt: "desc" }, { updatedAt: "desc" }],
    });
  }
  return prisma.contest.findMany({
    where,
    orderBy: { createdAt: "desc" },
  });
}

export async function createContest(
  data: Prisma.ContestCreateInput
): Promise<Contest> {
  if (
    postReferenceCustodyEnabled() &&
    data.sourceNoteId &&
    data.status &&
    !["DRAFT", "CANCELLED"].includes(data.status)
  ) {
    return prisma.$transaction(async (tx) => {
      const row = await tx.contest.create({ data });
      if (row.sourceNoteId) await protectContestSources(tx, [row.sourceNoteId]);
      return row;
    });
  }
  return prisma.contest.create({ data });
}

export async function updateContest(
  contestId: string,
  data: Prisma.ContestUpdateInput
): Promise<Contest> {
  const custody = data.lockedAt && financialCustody();
  if (custody)
    return prisma.$transaction(
      async (tx) => {
        const row = await tx.contest.update({ where: { id: contestId }, data });
        if (row.lockedAt && (row.plannedPayoutSats ?? 0) > 0) {
          const winners = await tx.contestWinner.findMany({
            where: { contestId, isAlternate: false, rewardSats: { gt: 0 } },
            select: { entry: { select: { entryEventId: true } } },
            take: 513,
          });
          if (winners.length > 512 || !winners.length)
            throw new Error("Unverified contest winners");
          const ids = winners.map((w) => w.entry.entryEventId);
          if (row.sourceNoteId) ids.push(row.sourceNoteId);
          await protectFinancialNotes(tx, custody, ids);
        }
        return row;
      },
      { isolationLevel: "Serializable" }
    );
  if (postReferenceCustodyEnabled() && (data.status || data.sourceNoteId)) {
    return prisma.$transaction(async (tx) => {
      const row = await tx.contest.update({ where: { id: contestId }, data });
      if (row.sourceNoteId && !["DRAFT", "CANCELLED"].includes(row.status))
        await protectContestSources(tx, [row.sourceNoteId]);
      return row;
    });
  }
  return prisma.contest.update({ where: { id: contestId }, data });
}

export async function deleteContest(contestId: string): Promise<Contest> {
  return prisma.contest.delete({ where: { id: contestId } });
}
