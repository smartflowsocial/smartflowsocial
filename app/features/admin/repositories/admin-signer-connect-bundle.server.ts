/**
 * NIP-46 reconnect statistics.
 */

import { prisma } from "~/lib/prisma.server";

import type { DateRangeBounds } from "../metrics/date-range";
import { confidenceForRate } from "../metrics/resolve-confidence";

export interface SignerConnectHealthBundle {
  reconnectAttemptsInRange: number;
  reconnectFailuresInRange: number;
  reconnectFailureRatePct: number | null;
  distinctUsersWithFailureInRange: number;
  failuresByBucket: Array<{ bucket: string; count: number }>;
  reconnectConfidence: ReturnType<typeof confidenceForRate>;
}

export async function getSignerConnectHealthBundle(
  bounds: DateRangeBounds
): Promise<SignerConnectHealthBundle> {
  const [reconnectStats, failureUsers, bucketRows] = await Promise.all([
    prisma.signerReconnectEvent.groupBy({
      by: ["success"],
      where: {
        createdAt: { gte: bounds.from, lt: bounds.to },
      },
      _count: { _all: true },
    }),
    prisma.signerReconnectEvent.findMany({
      where: {
        success: false,
        createdAt: { gte: bounds.from, lt: bounds.to },
      },
      select: { userId: true },
      distinct: ["userId"],
    }),
    prisma.signerReconnectEvent.groupBy({
      by: ["failureBucket"],
      where: {
        success: false,
        createdAt: { gte: bounds.from, lt: bounds.to },
      },
      _count: { _all: true },
    }),
  ]);

  const attempts = reconnectStats.reduce((s, r) => s + r._count._all, 0);
  const failures =
    reconnectStats.find((r) => r.success === false)?._count._all ?? 0;
  const reconnectFailureRatePct =
    attempts === 0 ? null : Math.round((failures / attempts) * 1000) / 10;

  const failuresByBucket = bucketRows
    .filter((r) => r.failureBucket !== null)
    .map((r) => ({
      bucket: String(r.failureBucket),
      count: r._count._all,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    reconnectAttemptsInRange: attempts,
    reconnectFailuresInRange: failures,
    reconnectFailureRatePct,
    distinctUsersWithFailureInRange: failureUsers.length,
    failuresByBucket,
    reconnectConfidence: confidenceForRate(attempts - failures, attempts),
  };
}
