import { NWCClient } from "@getalby/sdk";

import {
  BTCPAY_MIN_ONCHAIN_CONFIRMS_FOR_ACCESS,
  btcpayGetInvoiceSnapshot,
} from "~/features/payments/btcpay.server";
import { lookupIncomingInvoice } from "~/features/payments/incoming-nwc-lookup";
import { nwcTimeouts } from "~/features/payments/nwc-authorized-pay.server";
import { env } from "~/lib/env.server";
import { logError } from "~/lib/error-logger.server";
import { prisma } from "~/lib/prisma.server";

import { OWNER_NWC_MISSING } from "./payment-owner-wallet-invoice-timeout.server";
import { getOwnerNwcWithRelayOverrides } from "./payment-shared.server";
import {
  handlePaymentCompleted,
  handlePaymentTimeout,
} from "./payment.handlers.server";

function isBtcpayInvoiceTerminalFailure(status: string): boolean {
  const s = status.trim().toLowerCase();
  return s === "expired" || s === "invalid";
}

function resolvePlanIdForManualVerify(
  payment: {
    purpose: string;
    fixedPrice: boolean;
    Subscription: { planId: string | null } | null;
  },
  paymentId: string
): string | null {
  if (payment.purpose === "GIVEAWAY_FINALIZATION") {
    return "__giveaway_finalization__";
  }
  if (!payment.fixedPrice && payment.Subscription?.planId) {
    return payment.Subscription.planId;
  }
  const parts = paymentId.split("_");
  if (parts.length >= 3) {
    return parts[0] ?? null;
  }
  return null;
}

async function verifyBtcpayPaymentManually(params: {
  paymentId: string;
  userId: string;
  planId: string;
  btcpayInvoiceId: string;
  expiresAt: Date | null;
  fixedAmountSats?: number;
}): Promise<{
  success: boolean;
  paid: boolean;
  message: string;
  btcpayAwaitingConfirmations?: boolean;
}> {
  const graceEnd =
    params.expiresAt != null
      ? new Date(params.expiresAt.getTime() + 48 * 60 * 60 * 1000)
      : null;
  if (
    params.fixedAmountSats == null &&
    graceEnd != null &&
    graceEnd < new Date()
  ) {
    return {
      success: false,
      paid: false,
      message:
        "Payment window has ended. Please contact support if you already paid.",
    };
  }

  try {
    const snap = await btcpayGetInvoiceSnapshot(
      params.btcpayInvoiceId,
      params.fixedAmountSats != null
        ? {
            paymentId: params.paymentId,
            userId: params.userId,
            planId: params.planId,
            amountSats: params.fixedAmountSats,
          }
        : undefined
    );
    const { invoiceStatus: status } = snap;

    if (
      isBtcpayInvoiceTerminalFailure(status) &&
      !snap.hasOnChainPaymentStarted &&
      (params.fixedAmountSats == null ||
        (snap.monitoringEndsAt != null && snap.monitoringEndsAt <= Date.now()))
    ) {
      await handlePaymentTimeout(params.paymentId);
      return {
        success: true,
        paid: false,
        message: "Invoice expired or was invalidated",
      };
    }

    const confOk =
      snap.maxOnChainConfirmations >= BTCPAY_MIN_ONCHAIN_CONFIRMS_FOR_ACCESS;

    if (snap.hasOnChainPaymentStarted && confOk) {
      const completed = await handlePaymentCompleted(
        params.paymentId,
        params.userId,
        params.planId
      );
      if (!completed) {
        return {
          success: false,
          paid: false,
          message: "Settlement needs support to grant access",
        };
      }
      return {
        success: true,
        paid: true,
        message: "Payment verified and completed",
      };
    }

    if (snap.hasOnChainPaymentStarted && !confOk) {
      return {
        success: true,
        paid: false,
        btcpayAwaitingConfirmations: true,
        message: "Payment seen; waiting for first on-chain confirmation",
      };
    }

    return {
      success: true,
      paid: false,
      message: "Payment not received yet",
    };
  } catch (error) {
    logError(error instanceof Error ? error : new Error(String(error)), {
      paymentId: params.paymentId,
      message: "Failed to verify BTCPay invoice",
    });
    return {
      success: false,
      paid: false,
      message: "Failed to verify payment",
    };
  }
}

async function verifyNwcPaymentManually(params: {
  paymentId: string;
  userId: string;
  planId: string;
  paymentHash: string;
  amountSats: number;
  fixedPrice: boolean;
}): Promise<{
  success: boolean;
  paid: boolean;
  message: string;
  outcome: "settled" | "unpaid" | "inconclusive";
}> {
  const ownerNwc = env.OWNER_NWC;
  if (!ownerNwc) {
    return {
      success: false,
      paid: false,
      outcome: "inconclusive",
      message: OWNER_NWC_MISSING,
    };
  }

  const { credentials: ownerNwcCredentials, relays: ownerRelays } =
    getOwnerNwcWithRelayOverrides(ownerNwc);

  const nwcClient = new NWCClient({
    nostrWalletConnectUrl: ownerNwcCredentials,
  });

  try {
    const verdict = await lookupIncomingInvoice({
      lookup: (paymentHash) =>
        nwcClient.lookupInvoice({ payment_hash: paymentHash }),
      paymentHash: params.paymentHash,
      expectedAmountSats: params.amountSats,
      requireExactTerms: params.fixedPrice,
      timeoutMs: nwcTimeouts().reconcileMs,
    });

    if (verdict.kind === "unpaid") {
      await prisma.payment.updateMany({
        where: {
          id: params.paymentId,
          purpose: "SUBSCRIPTION",
          status: { in: ["PENDING", "EXPIRED"] },
        },
        data: {
          status: "EXPIRED",
          failedAt: new Date(),
          failureReason: "Provider confirmed unpaid",
          walletChargeStartedAt: null,
          renewalPeriodEnd: null,
        },
      });
      return {
        success: true,
        paid: false,
        outcome: "unpaid",
        message: "Invoice is not paid",
      };
    }
    if (verdict.kind !== "settled") {
      return {
        success:
          verdict.reason !== "lookup_timeout" &&
          verdict.reason !== "lookup_failed",
        paid: false,
        outcome: "inconclusive",
        message:
          verdict.reason === "lookup_timeout"
            ? "Payment lookup did not finish in time"
            : verdict.reason === "not_settled"
              ? "Payment not settled yet"
              : "Payment could not be verified",
      };
    }

    const completed = await handlePaymentCompleted(
      params.paymentId,
      params.userId,
      params.planId
    );
    if (!completed) {
      return {
        success: false,
        paid: false,
        outcome: "inconclusive",
        message: "Settlement needs support to grant access",
      };
    }

    if (verdict.preimage) {
      await prisma.payment.updateMany({
        where: { id: params.paymentId, preimage: null },
        data: { preimage: verdict.preimage },
      });
    }

    return {
      success: true,
      paid: true,
      outcome: "settled",
      message: "Payment verified and completed",
    };
  } catch (error) {
    logError(error instanceof Error ? error : new Error(String(error)), {
      paymentId: params.paymentId,
      ownerRelays,
      message: "Failed to verify payment via lookup_invoice",
    });
    return {
      success: false,
      paid: false,
      outcome: "inconclusive",
      message: "Failed to verify payment",
    };
  } finally {
    try {
      nwcClient.close();
    } catch {
      // The lookup result is already decided.
    }
  }
}

/**
 * Manually verify and complete a payment if it was received but not detected
 */
export async function manuallyVerifyPayment(paymentId: string): Promise<{
  success: boolean;
  paid: boolean;
  message: string;
  btcpayAwaitingConfirmations?: boolean;
}> {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      Subscription: {
        select: {
          planId: true,
        },
      },
    },
  });

  if (!payment) {
    return {
      success: false,
      paid: false,
      message: "Payment not found",
    };
  }

  if (
    payment.status === "EXPIRED" &&
    payment.failureReason === "Provider confirmed unpaid"
  ) {
    return { success: true, paid: false, message: "Invoice expired unpaid" };
  }

  if (payment.status === "COMPLETED") {
    return {
      success: true,
      paid: true,
      message: "Payment already completed",
    };
  }

  const planId = resolvePlanIdForManualVerify(payment, paymentId);

  if (!planId) {
    return {
      success: false,
      paid: false,
      message: "Could not determine plan for this payment",
    };
  }

  if (!["PENDING", "EXPIRED"].includes(payment.status) || !payment.userId) {
    return {
      success: true,
      paid: false,
      message: "Payment is not pending",
    };
  }

  if (
    payment.billingPaymentMethod === "btc_btcpay_onchain" &&
    payment.btcpayInvoiceId
  ) {
    return verifyBtcpayPaymentManually({
      paymentId,
      userId: payment.userId,
      planId,
      btcpayInvoiceId: payment.btcpayInvoiceId,
      expiresAt: payment.expiresAt,
      fixedAmountSats: payment.fixedPrice ? payment.amount : undefined,
    });
  }

  return verifyNwcPaymentManually({
    paymentId,
    userId: payment.userId,
    planId,
    paymentHash: payment.paymentHash,
    amountSats: payment.amount,
    fixedPrice: payment.fixedPrice,
  });
}
