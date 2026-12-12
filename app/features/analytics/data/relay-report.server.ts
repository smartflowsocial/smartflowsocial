import { Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

import { relayReportPageSize, type RelayOutcome } from "../relay-report";

export function readRelayReportEvidence(args: {
  userId: string;
  relay: string;
  start: Date;
  end: Date;
  outcome: RelayOutcome | null;
  page: number;
}) {
  const { userId, relay, start, end, outcome, page } = args;
  return prisma.$transaction(
    async (tx) => {
      const anchor = await tx.publishRelayAck.findFirst({
        where: { id: relay, userId },
        select: { relayUrl: true },
      });
      if (!anchor) return null;

      const scope = {
        userId,
        relayUrl: anchor.relayUrl,
        createdAt: { gte: start, lt: end },
      };
      const [counts, attempts] = await Promise.all([
        tx.publishRelayAck.groupBy({
          by: ["status"],
          where: scope,
          _count: { _all: true },
        }),
        tx.publishRelayAck.findMany({
          where: { ...scope, ...(outcome ? { status: outcome } : {}) },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * relayReportPageSize,
          take: relayReportPageSize,
          select: {
            id: true,
            eventId: true,
            status: true,
            createdAt: true,
            receivedAt: true,
          },
        }),
      ]);
      const totals = Object.fromEntries(
        counts.map(({ status, _count }) => [status, _count._all])
      ) as Partial<Record<RelayOutcome, number>>;
      const total = Object.values(totals).reduce(
        (sum, count) => sum + count,
        0
      );
      return {
        relayUrl: anchor.relayUrl,
        totals,
        total,
        matches: outcome ? (totals[outcome] ?? 0) : total,
        attempts,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
  );
}

export async function readPublicRelayReportEvents(
  userId: string,
  ids: string[]
) {
  if (!ids.length) return { indexed: [], tracked: [] };
  const [indexed, tracked] = await Promise.all([
    prisma.postPerformanceLatest.findMany({
      where: {
        userId,
        nostrEventId: { in: ids },
        countSource: "NOSTRMASH",
        missingFromIndex: false,
      },
      select: { nostrEventId: true },
    }),
    prisma.trackedAuthorEvent.findMany({
      where: { userId, nostrEventId: { in: ids } },
      select: {
        nostrEventId: true,
        kind: true,
        firstIndexedAt: true,
        firstCanonicalSnapshotAt: true,
      },
    }),
  ]);
  return { indexed, tracked };
}
