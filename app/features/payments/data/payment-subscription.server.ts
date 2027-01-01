import { addMonths } from "date-fns";
/**
 * Subscription update logic shared by payment commands and handlers.
 * Isolated to avoid circular dependency between commands and handlers.
 */

import { FIXED_AUTO_RENEW_MODE } from "~/features/payments/checkout/hosted-offer";
import { afterSubscriptionUpdated } from "~/infra/blastr/entitlement-sync.server";
import { prisma } from "~/lib/prisma.server";

/** Thrown when Founder seat cap is reached at subscription grant time (race-safe inside transactions). */
export class FounderSeatSoldOutError extends Error {
  override name = "FounderSeatSoldOutError";
  constructor() {
    super("Founder access is sold out.");
  }
}

interface SubscriptionCountTx {
  subscription: {
    count: (args: {
      where: { planId: string; status: "ACTIVE"; userId: { not: string } };
    }) => Promise<number>;
  };
}

async function assertFounderSeatAvailableInTx(
  tx: SubscriptionCountTx,
  plan: { id: string; founderSeatCap: number | null },
  userId: string
): Promise<void> {
  if (plan.founderSeatCap == null) return;
  const others = await tx.subscription.count({
    where: {
      planId: plan.id,
      status: "ACTIVE",
      userId: { not: userId },
    },
  });
  if (others >= plan.founderSeatCap) {
    throw new FounderSeatSoldOutError();
  }
}

function readSubscriptionPayment(paymentId: string) {
  return prisma.payment.findUnique({
    where: { id: paymentId },
    select: {
      amount: true,
      amountUsd: true,
      fixedPrice: true,
      renewalPeriodEnd: true,
      nwcAuthorizationVersion: true,
      billingCadence: true,
      accessDurationMonths: true,
      billingPaymentMethod: true,
    },
  });
}

/**
 * Updates user subscription and account status
 */
export async function updateUserSubscription(
  userId: string,
  planId: string,
  paymentId: string
): Promise<void> {
  const plan = await prisma.plan.findUnique({
    where: { id: planId },
  });

  if (!plan) {
    throw new Error(`Plan ${planId} not found`);
  }

  let satsAmount = 0;
  let payment: Awaited<ReturnType<typeof readSubscriptionPayment>> = null;

  if (paymentId && !paymentId.startsWith("free_")) {
    payment = await readSubscriptionPayment(paymentId);
    satsAmount = payment?.amount ?? 0;
  }

  const now = new Date();
  const isLifetime = plan.enableLifetimeAccess;
  const billingCadence = payment?.billingCadence ?? "monthly";
  const accessDurationMonths =
    payment?.accessDurationMonths ?? (billingCadence === "yearly" ? 12 : 1);
  const paymentMethod = payment?.billingPaymentMethod ?? "lightning_one_time";

  const currentPeriodStart = now;
  let currentPeriodEnd: Date | null = null;
  let nextPaymentDue: Date | null = null;

  if (!isLifetime) {
    currentPeriodEnd = addMonths(now, accessDurationMonths);
    nextPaymentDue = currentPeriodEnd;
  }

  await prisma.$transaction(async (tx) => {
    await assertFounderSeatAvailableInTx(tx, plan, userId);

    const subscriptionId = `sub_${userId}_${planId}_${Date.now()}`;
    const renewalMode = "manual";
    const renewalPriceSats = null;

    const subscription = await tx.subscription.upsert({
      where: { userId },
      create: {
        id: subscriptionId,
        userId,
        planId,
        status: "ACTIVE",
        renewalMode,
        renewalPriceSats,
        billingCadence,
        accessDurationMonths,
        paymentMethod,
        renewalFailureCount: 0,
        lastRenewalAttemptAt: null,
        nextRenewalAttemptAt: null,
        gracePeriodEndsAt: null,
        currentPeriodStart,
        currentPeriodEnd,
        nextPaymentDue,
        startDate: now,
        lastPaymentDate: now,
        plan: planId,
        amountSats: BigInt(satsAmount),
        amountUsd: payment?.amountUsd ?? null,
      },
      update: {
        planId,
        status: "ACTIVE",
        renewalMode,
        renewalPriceSats,
        billingCadence,
        accessDurationMonths,
        paymentMethod,
        renewalFailureCount: 0,
        lastRenewalAttemptAt: null,
        nextRenewalAttemptAt: null,
        gracePeriodEndsAt: null,
        currentPeriodStart,
        currentPeriodEnd,
        nextPaymentDue,
        lastPaymentDate: now,
        plan: planId,
        amountSats: BigInt(satsAmount),
        amountUsd: payment?.amountUsd ?? null,
        cancelAtPeriodEnd: false,
      },
      select: { id: true },
    });

    if (payment && paymentId && !paymentId.startsWith("free_")) {
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          subscriptionId: subscription.id,
        },
      });
    }

    await tx.user.update({
      where: { id: userId },
      data: {
        isEnabled: true,
      },
    });
  });

  await afterSubscriptionUpdated(userId);
}

/**
 * Extends (tops up) a user's subscription, preserving remaining time.
 *
 * Extension base is max(now, currentPeriodEnd). This prevents users from losing time
 * when topping up before their current term ends.
 */
export async function extendUserSubscriptionFromPayment(
  userId: string,
  planId: string,
  paymentId: string
): Promise<void> {
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan) {
    throw new Error(`Plan ${planId} not found`);
  }

  let satsAmount = 0;
  let payment: Awaited<ReturnType<typeof readSubscriptionPayment>> = null;

  if (paymentId && !paymentId.startsWith("free_")) {
    payment = await readSubscriptionPayment(paymentId);
    satsAmount = payment?.amount ?? 0;
  }

  const now = new Date();
  const isLifetime = plan.enableLifetimeAccess;
  const billingCadence = payment?.billingCadence ?? "monthly";
  const accessDurationMonths =
    payment?.accessDurationMonths ?? (billingCadence === "yearly" ? 12 : 1);
  const paymentMethod = payment?.billingPaymentMethod ?? "lightning_one_time";

  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}), 81120)`;
    if (plan.founderSeatCap != null) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(81120, 21)`;
    }
    const completed = await tx.payment.updateMany({
      where: { id: paymentId, userId, status: { in: ["PENDING", "EXPIRED"] } },
      data: {
        status: "COMPLETED",
        paidAt: now,
        failedAt: null,
        failureReason: null,
      },
    });
    if (completed.count !== 1) return false;
    await assertFounderSeatAvailableInTx(tx, plan, userId);

    const subscriptionId = `sub_${userId}_${planId}_${Date.now()}`;
    const existingSub = await tx.subscription.findUnique({
      where: { userId },
      include: { Plan: true },
    });
    if (
      existingSub?.Plan?.enableLifetimeAccess &&
      existingSub.status === "ACTIVE"
    ) {
      await tx.payment.update({
        where: { id: paymentId },
        data: { subscriptionId: existingSub.id },
      });
      return false;
    }

    const wallet =
      payment?.billingPaymentMethod === "nwc_auto_renew"
        ? await tx.user.findUnique({
            where: { id: userId },
            select: { nwcEnabled: true, nwcAuthorizationVersion: true },
          })
        : null;
    const consent =
      !isLifetime &&
      payment?.fixedPrice &&
      wallet?.nwcEnabled &&
      (payment.renewalPeriodEnd
        ? existingSub?.renewalMode === FIXED_AUTO_RENEW_MODE &&
          existingSub.renewalPriceSats === satsAmount &&
          existingSub.billingCadence === billingCadence
        : payment.nwcAuthorizationVersion != null &&
          wallet.nwcAuthorizationVersion === payment.nwcAuthorizationVersion);
    const renewalMode = consent ? FIXED_AUTO_RENEW_MODE : "manual";
    const renewalPriceSats = consent ? satsAmount : null;
    const cancelAtPeriodEnd =
      payment?.renewalPeriodEnd != null &&
      (existingSub?.cancelAtPeriodEnd ?? false);

    const base =
      existingSub?.currentPeriodEnd && existingSub.currentPeriodEnd > now
        ? existingSub.currentPeriodEnd
        : now;

    const currentPeriodStart = now;
    let currentPeriodEnd: Date | null = null;
    let nextPaymentDue: Date | null = null;

    if (!isLifetime) {
      currentPeriodEnd = addMonths(base, accessDurationMonths);
      nextPaymentDue = currentPeriodEnd;
    }

    const subscription = await tx.subscription.upsert({
      where: { userId },
      create: {
        id: subscriptionId,
        userId,
        planId,
        status: "ACTIVE",
        renewalMode,
        renewalPriceSats,
        billingCadence,
        accessDurationMonths,
        paymentMethod,
        renewalFailureCount: 0,
        lastRenewalAttemptAt: null,
        nextRenewalAttemptAt: null,
        gracePeriodEndsAt: null,
        currentPeriodStart,
        currentPeriodEnd,
        nextPaymentDue,
        startDate: existingSub?.startDate ?? now,
        lastPaymentDate: now,
        plan: planId,
        amountSats: BigInt(satsAmount),
        amountUsd: payment?.amountUsd ?? null,
        cancelAtPeriodEnd,
      },
      update: {
        planId,
        status: "ACTIVE",
        renewalMode,
        renewalPriceSats,
        billingCadence,
        accessDurationMonths,
        paymentMethod,
        renewalFailureCount: 0,
        lastRenewalAttemptAt: null,
        nextRenewalAttemptAt: null,
        gracePeriodEndsAt: null,
        currentPeriodStart,
        currentPeriodEnd,
        nextPaymentDue,
        lastPaymentDate: now,
        plan: planId,
        amountSats: BigInt(satsAmount),
        amountUsd: payment?.amountUsd ?? null,
        cancelAtPeriodEnd,
      },
      select: { id: true },
    });

    if (payment && paymentId && !paymentId.startsWith("free_")) {
      await tx.payment.update({
        where: { id: paymentId },
        data: { subscriptionId: subscription.id },
      });
    }

    await tx.user.update({
      where: { id: userId },
      data: { isEnabled: true },
    });
    return true;
  });

  if (updated) await afterSubscriptionUpdated(userId);
}
