import type { Prisma } from "@prisma/client";

export async function lockAnalyticsHistory(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  userId: string
) {
  const [account] = await tx.$queryRaw<
    Array<{ analyticsHistoryClearedAt: Date | null }>
  >`
    SELECT "analyticsHistoryClearedAt" FROM "User"
    WHERE "id" = ${userId} AND "deletionStartedAt" IS NULL
    FOR UPDATE
  `;
  return account ?? null;
}

export async function canSaveAnalyticsHistory(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  userId: string,
  startsAt: Date
) {
  const account = await lockAnalyticsHistory(tx, userId);
  return Boolean(
    account &&
    (!account.analyticsHistoryClearedAt ||
      startsAt >= account.analyticsHistoryClearedAt)
  );
}
