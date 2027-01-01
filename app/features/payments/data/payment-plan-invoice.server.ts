import { randomUUID } from "node:crypto";

import { LN, SATS } from "@getalby/sdk/lnclient";

import { FIXED_AUTO_RENEW_MODE } from "~/features/payments/checkout/hosted-offer";
import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import type {
  CreateInvoiceParams,
  InvoiceResponse,
} from "~/features/payments/types";
import { assertBolt11MatchesAuthorizedAmount } from "~/features/referral/bolt11-invoice.server";
import { env } from "~/lib/env.server";
import { logError } from "~/lib/error-logger.server";
import { ExternalServiceError } from "~/lib/errors";
import { prisma } from "~/lib/prisma.server";

import { hostedBillingPaused } from "../services/hosted-billing-pause.server";

import { createBtcpayPlanInvoice } from "./btcpay-plan-invoice.server";
import { handleFreePlanInvoice } from "./payment-free-plan.server";
import { manuallyVerifyPayment } from "./payment-manual-verify.server";
import {
  OWNER_NWC_MISSING,
  withOwnerWalletInvoiceRequestTimeout,
} from "./payment-owner-wallet-invoice-timeout.server";
import {
  getOwnerNwcWithRelayOverrides,
  isLikelyWebsocketRelayError,
} from "./payment-shared.server";
import {
  extractInvoiceFromRequest,
  extractPaymentHashFromRequest,
} from "./payment-utils.server";
import {
  unresolvedSubscriptionPayments,
  getPlanPriceSats,
} from "./payment.queries.server";

/**
 * Creates an invoice for a specific plan using owner's NWC
 */
export async function createPlanInvoice({
  planId,
  userId,
  description,
  expectedAmountSats,
  renewal,
  billingCadence = "monthly",
  accessDurationMonths = billingCadence === "yearly" ? 12 : 1,
  billingPaymentMethod = "lightning_one_time",
}: CreateInvoiceParams): Promise<InvoiceResponse> {
  if (currentDeployment().mode === "self-hosted") {
    throw new ExternalServiceError("Hosted checkout is unavailable.", 403, {});
  }
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan?.isActive) {
    throw new ExternalServiceError("This plan is unavailable.", 404, {});
  }
  if (
    planId === "free" &&
    plan.planBillingModel === "free" &&
    billingCadence === "monthly" &&
    accessDurationMonths === 1 &&
    billingPaymentMethod === "lightning_one_time" &&
    !renewal
  ) {
    const current = await prisma.subscription.findUnique({
      where: { userId },
      include: { Plan: true },
    });
    if (
      current?.Plan?.enableLifetimeAccess ||
      (current?.planId !== "free" &&
        current?.currentPeriodEnd &&
        current.currentPeriodEnd > new Date())
    ) {
      throw new ExternalServiceError(
        "Manage your current plan in billing settings.",
        409,
        {}
      );
    }
    return handleFreePlanInvoice(userId, planId, description);
  }

  if (hostedBillingPaused()) {
    throw new ExternalServiceError(
      "New payments are temporarily paused. Existing invoices can still be checked.",
      503,
      {}
    );
  }

  const amountSats = await getPlanPriceSats({
    planId,
    billingCadence,
    accessDurationMonths,
    paymentMethod: billingPaymentMethod,
  });
  if (amountSats === null) {
    throw new ExternalServiceError(
      "This billing option is unavailable.",
      400,
      {}
    );
  }
  if (amountSats !== expectedAmountSats) {
    throw new ExternalServiceError(
      "The price changed. Refresh the plans page and review the current total.",
      409,
      {}
    );
  }
  if (renewal && billingPaymentMethod !== "nwc_auto_renew") {
    throw new ExternalServiceError(
      "This option does not renew automatically.",
      400,
      {}
    );
  }

  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}), 81120)`;
      const current = await tx.subscription.findUnique({
        where: { userId },
        include: { Plan: true },
      });
      const unresolved = await tx.payment.findFirst({
        where: unresolvedSubscriptionPayments(userId, current?.lastPaymentDate),
        select: { id: true },
      });
      if (unresolved) {
        throw new ExternalServiceError(
          "An earlier checkout is awaiting payment or confirmation. Check billing history before starting another payment.",
          409,
          {}
        );
      }
      if (current?.Plan?.enableLifetimeAccess && current.status === "ACTIVE") {
        throw new ExternalServiceError(
          "This account already has lifetime access.",
          409,
          {}
        );
      }
      if (
        renewal &&
        (current?.id !== renewal.subscriptionId ||
          current.currentPeriodEnd?.getTime() !== renewal.periodEnd.getTime() ||
          current.renewalMode !== FIXED_AUTO_RENEW_MODE ||
          current.renewalPriceSats !== amountSats ||
          current.planId !== planId ||
          current.billingCadence !== billingCadence ||
          current.cancelAtPeriodEnd)
      ) {
        throw new ExternalServiceError(
          "Renewal authorization changed.",
          409,
          {}
        );
      }
      if (planId === "founder") {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(81120, 21)`;
        const [claimed, reserved] = await Promise.all([
          tx.subscription.count({ where: { planId, status: "ACTIVE" } }),
          tx.payment.count({
            where: {
              id: { startsWith: "founder_" },
              status: "PENDING",
              OR: [
                { fixedPrice: true },
                { btcpayInvoiceId: { not: null } },
                { expiresAt: { gt: new Date() } },
              ],
            },
          }),
        ]);
        if (claimed + reserved >= Math.min(plan.founderSeatCap ?? 21, 21)) {
          throw new ExternalServiceError(
            "Founder seats are claimed or reserved.",
            409,
            {}
          );
        }
      }
      const paymentId = `${planId}_${randomUUID()}_${userId}`;
      const terms = {
        id: paymentId,
        userId,
        amount: amountSats,
        fixedPrice: true,
        billingCadence,
        accessDurationMonths,
        billingPaymentMethod,
        description: description ?? `${plan.name} plan subscription`,
        subscriptionId: renewal?.subscriptionId,
        renewalPeriodEnd: renewal?.periodEnd,
      };
      if (billingPaymentMethod === "btc_btcpay_onchain") {
        const result = await createBtcpayPlanInvoice({
          planId,
          planName: plan.name,
          userId,
          paymentId,
          amountSats,
        });
        await tx.payment.create({
          data: {
            ...terms,
            invoice: result.invoice,
            paymentHash: result.paymentHash,
            expiresAt: result.expiresAt,
            btcpayInvoiceId: result.btcpayInvoiceId,
          },
        });
        return result;
      }

      const result = await createLightningPlanInvoice({
        plan,
        paymentId,
        amountSats,
        description: terms.description,
        userId,
      });
      const usedInvoice = await tx.payment.findFirst({
        where: { paymentHash: result.paymentHash },
        select: { id: true },
      });
      if (usedInvoice) {
        throw new ExternalServiceError(
          "The wallet returned an invoice already in use.",
          502,
          {}
        );
      }
      await tx.payment.create({
        data: {
          ...terms,
          invoice: result.invoice,
          paymentHash: result.paymentHash,
          expiresAt: result.expiresAt,
        },
      });
      return result;
    },
    { timeout: 45_000, maxWait: 5_000 }
  );
}

async function createLightningPlanInvoice({
  plan,
  paymentId,
  amountSats,
  description,
  userId,
}: {
  plan: { id: string; name: string };
  paymentId: string;
  amountSats: number;
  description: string;
  userId: string;
}): Promise<InvoiceResponse> {
  const planId = plan.id;
  const credentials = env.OWNER_NWC;
  if (!credentials) {
    throw new Error(OWNER_NWC_MISSING);
  }

  const { credentials: ownerNwcCredentials, relays: ownerRelays } =
    getOwnerNwcWithRelayOverrides(credentials);
  const ln = new LN(ownerNwcCredentials) as unknown as {
    requestPayment: (
      amount: unknown,
      args?: { description?: string; expiry?: number }
    ) => Promise<{
      onPaid: (callback: () => void) => {
        onTimeout: (seconds: number, callback: () => void) => void;
      };
      onTimeout: (seconds: number, callback: () => void) => void;
    }>;
    close?: () => void;
  };
  try {
    const request = await withOwnerWalletInvoiceRequestTimeout(
      ln.requestPayment(SATS(amountSats), { description, expiry: 30 * 60 })
    );
    const invoiceString = extractInvoiceFromRequest(request);
    const decoded = assertBolt11MatchesAuthorizedAmount({
      invoice: invoiceString,
      authorizedSats: amountSats,
    });
    if (
      !decoded.ok ||
      decoded.paymentHash !==
        extractPaymentHashFromRequest(request).toLowerCase()
    ) {
      throw new Error(
        "Invoice amount or payment hash did not match the request"
      );
    }
    const expiresAt = new Date(decoded.expiresAtMs);

    request
      .onPaid(() => {
        void manuallyVerifyPayment(paymentId);
      })
      .onTimeout(1800, () => {
        // Expiry alone cannot establish that an invoice was unpaid.
      });

    return {
      invoice: decoded.invoice,
      paymentHash: decoded.paymentHash,
      amount: amountSats,
      expiresAt,
      paymentId,
      planName: plan.name,
      planId,
    };
  } catch (error) {
    try {
      ln.close?.();
    } catch {
      // The invoice request already failed. Closing the wallet client is cleanup.
    }
    if (error instanceof ExternalServiceError) {
      logError(error, {
        planId,
        userId,
        ownerRelays,
        message: "Failed to create invoice",
      });
      throw error;
    }

    const err = error instanceof Error ? error : new Error(String(error));
    logError(err, {
      planId,
      userId,
      ownerRelays,
      message: "Failed to create invoice",
    });

    if (isLikelyWebsocketRelayError(err.message)) {
      throw new ExternalServiceError(
        "Payments are temporarily unavailable (cannot reach the Lightning relay). Please try again in a few minutes.",
        503,
        {
          planId,
          userId,
          ownerRelays,
          originalError: err.message,
        }
      );
    }

    throw new ExternalServiceError(
      "Failed to create payment invoice. Please try again later.",
      502,
      {
        planId,
        userId,
        ownerRelays,
        originalError: err.message,
      }
    );
  }
}
