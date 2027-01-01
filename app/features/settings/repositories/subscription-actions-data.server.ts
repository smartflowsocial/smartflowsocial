/**
 * Subscription actions data (cancel at period end, schedule downgrade). Prisma confined here.
 */

import { FIXED_AUTO_RENEW_MODE } from "~/features/payments/checkout/hosted-offer";
import { prisma } from "~/lib/prisma.server";

export async function updateSubscriptionCancelAtPeriodEnd(
  userId: string,
  cancelAtPeriodEnd: boolean
) {
  return prisma.subscription.update({
    where: { userId },
    data: { cancelAtPeriodEnd },
  });
}

export async function updateSubscriptionCancelAtPeriodEndAndMetadata(
  userId: string,
  data: { cancelAtPeriodEnd: boolean; metadata: Record<string, unknown> }
) {
  return prisma.subscription.update({
    where: { userId },
    data,
  });
}

export async function updateFixedRenewalConsent({
  userId,
  planId,
  subscriptionId,
  billingCadence,
  periodStart,
  periodEnd,
  amount,
}: {
  userId: string;
  planId: string;
  subscriptionId: string;
  billingCadence: "monthly" | "yearly";
  periodStart: Date;
  periodEnd: Date;
  amount: number;
}) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}), 81120)`;
    const unresolved = await tx.payment.findFirst({
      where: {
        userId,
        purpose: "SUBSCRIPTION",
        billingPaymentMethod: "nwc_auto_renew",
        status: { in: ["PENDING", "EXPIRED"] },
        OR: [
          { walletChargeStartedAt: { not: null } },
          { fixedPrice: false, status: "PENDING" },
          {
            fixedPrice: false,
            status: "EXPIRED",
            createdAt: {
              gte: periodStart,
            },
            failureReason: { not: "Provider confirmed unpaid" },
          },
        ],
      },
      select: { id: true },
    });
    if (unresolved) return 0;
    const updated = await tx.subscription.updateMany({
      where: {
        id: subscriptionId,
        userId,
        planId: planId,
        status: "ACTIVE",
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        billingCadence,
        User: { nwcEnabled: true, encryptedNwc: { not: null }, isChild: false },
      },
      data: {
        renewalMode: FIXED_AUTO_RENEW_MODE,
        renewalPriceSats: amount,
        paymentMethod: "nwc_auto_renew",
      },
    });
    return updated.count;
  });
}
