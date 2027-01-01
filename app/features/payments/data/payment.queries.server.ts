import type { Prisma } from "@prisma/client";

/**
 * Payment read-only queries: plans, subscription, payment history, status.
 */

import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import {
  parentSubscriptionCoversLinkedChild,
  parentSubscriptionGrantsRelayFanout,
} from "~/features/payments/linked-account-subscription";
import { prisma } from "~/lib/prisma.server";

import {
  isSupportedHostedOffer,
  type HostedOffer,
} from "../checkout/hosted-offer";

/**
 * Gets a plan by its ID
 */
export async function getPlanById(planId: string) {
  return prisma.plan.findUnique({
    where: { id: planId },
  });
}

/**
 * Gets all plans from database
 */
export async function getAllPlans() {
  return await prisma.plan.findMany({
    where: { isActive: true },
    orderBy: { sortOrder: "asc" },
  });
}

/** Active subscriptions consuming a Founder (or other seat-capped) plan. */
export async function countActiveSubscriptionsForPlan(planId: string) {
  return prisma.subscription.count({
    where: { planId, status: "ACTIVE" },
  });
}

export async function listActivePlanPricesForPlans(planIds: string[]) {
  if (planIds.length === 0) return [];
  const rows = await prisma.planPrice.findMany({
    where: { planId: { in: planIds }, isActive: true, priceSats: { gt: 0 } },
    select: {
      planId: true,
      billingCadence: true,
      accessDurationMonths: true,
      paymentMethod: true,
      priceSats: true,
    },
  });
  return rows.flatMap((row) =>
    row.priceSats != null && isSupportedHostedOffer(row)
      ? [{ ...row, priceSats: row.priceSats }]
      : []
  );
}

export async function getPlanPriceSats(
  offer: HostedOffer
): Promise<number | null> {
  if (!isSupportedHostedOffer(offer)) return null;
  const row = await prisma.planPrice.findFirst({
    where: {
      ...offer,
      isActive: true,
      priceSats: { gt: 0 },
      Plan: {
        isActive: true,
        purchasable: true,
        planBillingModel: { in: ["recurring", "lifetime"] },
      },
    },
    select: { priceSats: true },
  });
  return row?.priceSats ?? null;
}

export function unresolvedSubscriptionPayments(
  userId: string,
  lastPaymentDate?: Date | null
): Prisma.PaymentWhereInput {
  return {
    userId,
    purpose: "SUBSCRIPTION",
    status: { in: ["PENDING", "EXPIRED"] },
    amount: { gt: 0 },
    OR: [
      { walletChargeStartedAt: { not: null } },
      { status: "PENDING", fixedPrice: true },
      {
        status: "PENDING",
        billingPaymentMethod: "nwc_auto_renew",
        fixedPrice: false,
      },
      {
        status: "EXPIRED",
        billingPaymentMethod: "nwc_auto_renew",
        fixedPrice: false,
        createdAt: lastPaymentDate ? { gte: lastPaymentDate } : undefined,
        NOT: { failureReason: "Provider confirmed unpaid" },
      },
      { status: "PENDING", btcpayInvoiceId: { not: null } },
      { status: "PENDING", expiresAt: { gt: new Date() } },
    ],
  };
}

export async function getOpenSubscriptionPayment(
  userId: string,
  lastPaymentDate?: Date | null
) {
  return prisma.payment.findFirst({
    where: unresolvedSubscriptionPayments(userId, lastPaymentDate),
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      invoice: true,
      amount: true,
      amountUsd: true,
      paymentHash: true,
      expiresAt: true,
      btcpayInvoiceId: true,
      walletChargeStartedAt: true,
      billingPaymentMethod: true,
      fixedPrice: true,
    },
  });
}

/**
 * The subscription row stored for this user. Billing writes and renewal use
 * this. Feature access uses `getUserSubscription`, which may follow a parent.
 */
export async function getOwnUserSubscription(userId: string) {
  return await prisma.subscription.findUnique({
    where: { userId },
    include: {
      Plan: true,
    },
  });
}

/**
 * Subscription that decides plan access. A linked child follows the parent's
 * active multi-account plan instead of the child's own expired row.
 */
export async function getUserSubscription(userId: string) {
  const own = await getOwnUserSubscription(userId);
  const link = await prisma.user.findUnique({
    where: { id: userId },
    select: { isChild: true, parentNpub: true },
  });
  if (!link?.isChild || !link.parentNpub) return own;

  const parent = await prisma.user.findUnique({
    where: { npub: link.parentNpub },
    select: { id: true },
  });
  if (!parent || parent.id === userId) return own;

  const parentSubscription = await getOwnUserSubscription(parent.id);
  if (
    !parentSubscriptionCoversLinkedChild(parentSubscription, {
      deployment: currentDeployment(),
    })
  ) {
    return own;
  }
  return parentSubscription;
}

/**
 * Subscription that decides Blastr. A linked child uses the parent's active
 * fan-out plan even when the stricter linked-account cover check would leave
 * the child on its own row. The parent already publishes with that plan.
 */
export async function getRelayFanoutSubscription(userId: string) {
  const link = await prisma.user.findUnique({
    where: { id: userId },
    select: { isChild: true, parentNpub: true },
  });
  if (link?.isChild && link.parentNpub) {
    const parent = await prisma.user.findUnique({
      where: { npub: link.parentNpub },
      select: { id: true },
    });
    if (parent && parent.id !== userId) {
      const parentSubscription = await getOwnUserSubscription(parent.id);
      if (
        parentSubscriptionGrantsRelayFanout(parentSubscription, {
          deployment: currentDeployment(),
        })
      ) {
        return parentSubscription;
      }
    }
  }
  return getUserSubscription(userId);
}

/**
 * Gets user's payment history
 */
export async function getUserPaymentHistory(userId: string) {
  return await prisma.payment.findMany({
    where: {
      userId,
      status: "COMPLETED",
      purpose: "SUBSCRIPTION",
    },
    orderBy: { paidAt: "desc" },
    take: 20,
    select: {
      id: true,
      amount: true,
      amountUsd: true,
      description: true,
      paidAt: true,
      paymentMethod: true,
      paymentHash: true,
    },
  });
}

/**
 * Returns the userId that owns the payment, or null if not found.
 */
export async function getPaymentUserId(
  paymentId: string
): Promise<string | null> {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: { userId: true },
  });
  return payment?.userId ?? null;
}

/**
 * Checks the status of a payment
 */
export async function checkPaymentStatus(paymentId: string): Promise<{
  status: string;
  paid: boolean;
  paidAt?: Date;
}> {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: {
      status: true,
      paidAt: true,
    },
  });

  if (!payment) {
    throw new Error("Payment not found");
  }

  return {
    status: payment.status,
    paid: payment.status === "COMPLETED",
    paidAt: payment.paidAt ?? undefined,
  };
}
