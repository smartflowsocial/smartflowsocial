/**
 * Plans action handlers
 * Centralized action processing for plans page
 */

import { data } from "react-router";

import { requireUser } from "~/features/auth/session.server";
import {
  checkPaymentStatus,
  createPlanInvoice,
  getPaymentUserId,
  manuallyVerifyPayment,
} from "~/features/payments/data";
import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import { LINKED_CHILD_BILLING_ERROR } from "~/features/payments/linked-account-subscription";
import {
  NwcChargeError,
  nwcChargeFailureNotice,
  payBolt11WithUserNwc,
} from "~/features/payments/services/nwc-user-pay.server";
import { touchUserNwcLastUsed, updateUserNWC } from "~/features/user";
import { planSubscriptionDescription } from "~/lib/brand";
import {
  validateNWCString,
  WalletCredentialUnavailable,
} from "~/lib/encryption.server";
import { logError } from "~/lib/error-logger.server";
import { trackProductEvent } from "~/lib/product-events.server";
import { plansActionSchema, validateFormDataOrRespond } from "~/lib/validation";

import {
  claimCheckoutWalletCharge,
  clearSubscriptionWalletCharge,
} from "../repositories/subscription-renewal-data.server";

async function handleCheckPaymentIntent(paymentId: string, userId: string) {
  try {
    if ((await getPaymentUserId(paymentId)) !== userId) {
      return { success: false, error: "Payment not found", status: 404 };
    }
    trackProductEvent("checkout_payment_status_checked", { paymentId });
    const verification = await manuallyVerifyPayment(paymentId);
    const paymentStatus = await checkPaymentStatus(paymentId);

    if (paymentStatus.paid) {
      return {
        success: true,
        paid: true,
        paidAt: paymentStatus.paidAt,
        message: "Payment completed successfully!",
      };
    }

    return {
      success: true,
      paid: false,
      status: paymentStatus.status,
      message: verification.message,
    };
  } catch (error) {
    const { handleActionError } = await import("~/lib/error-handler.server");
    const errorResponse = handleActionError(error);
    const errorData: unknown =
      errorResponse instanceof Response ? await errorResponse.json() : null;
    const errorMessage =
      errorData &&
      typeof errorData === "object" &&
      !Array.isArray(errorData) &&
      "message" in errorData &&
      typeof (errorData as { message?: unknown }).message === "string"
        ? (errorData as { message: string }).message
        : "Failed to check payment status";
    return { success: false, error: errorMessage };
  }
}

function resolveDurationMonths(params: {
  billingCadence: "monthly" | "yearly";
  accessDurationMonths?: number;
}): number {
  if (typeof params.accessDurationMonths === "number")
    return params.accessDurationMonths;
  return params.billingCadence === "yearly" ? 12 : 1;
}

async function attemptImmediateNwcPayment(params: {
  userId: string;
  planId: string;
  nwcString: string;
  invoice: { invoice: string; paymentId: string };
}) {
  trackProductEvent("nwc_connect_attempted", {
    userId: params.userId,
    planId: params.planId,
  });
  let walletVersion: number;
  try {
    const savedWallet = await updateUserNWC(
      params.userId,
      params.nwcString,
      true
    );
    walletVersion = savedWallet.nwcAuthorizationVersion;
  } catch (error) {
    if (!(error instanceof WalletCredentialUnavailable)) throw error;
    return { ok: false as const, error: error.message, status: 503 as const };
  }
  trackProductEvent("nwc_connect_succeeded", {
    userId: params.userId,
    planId: params.planId,
  });

  try {
    const claimed = await claimCheckoutWalletCharge(
      params.invoice.paymentId,
      walletVersion
    );
    if (!claimed) return { ok: true as const, paid: false as const };
    await payBolt11WithUserNwc(params.nwcString, params.invoice.invoice);
    await touchUserNwcLastUsed(params.userId);
  } catch (error) {
    if (!(error instanceof NwcChargeError) || error.kind !== "unconfirmed") {
      const kind = error instanceof NwcChargeError ? error.kind : "unconfirmed";
      if (kind === "wallet_rejected") {
        await clearSubscriptionWalletCharge(params.invoice.paymentId);
      }
      logError(error instanceof Error ? error : new Error(String(error)), {
        userId: params.userId,
        planId: params.planId,
        kind,
        message: "Immediate NWC payment failed",
      });
      return {
        ok: false as const,
        error: nwcChargeFailureNotice(kind),
        status: 502 as const,
      };
    }
  }

  const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 3; i++) {
    const verification = await manuallyVerifyPayment(params.invoice.paymentId);
    if (verification.success && verification.paid) {
      return { ok: true as const, paid: true as const };
    }
    await sleep(500);
  }

  return { ok: true as const, paid: false as const };
}

async function handleSelectPlanIntent(
  selectData: Extract<
    (typeof plansActionSchema)["_output"],
    { intent: "select_plan" }
  >,
  request: Request
) {
  const user = await requireUser(request);

  if (user.isChild) {
    return {
      success: false,
      error: LINKED_CHILD_BILLING_ERROR,
      status: 400,
    };
  }

  trackProductEvent("checkout_lane_selected", {
    userId: user.id,
    planId: selectData.planId,
    paymentMode: selectData.paymentMode,
  });

  const cadence = selectData.billingCadence;
  const durationMonths = resolveDurationMonths({
    billingCadence: cadence,
    accessDurationMonths: selectData.accessDurationMonths,
  });
  const billingPaymentMethod =
    selectData.paymentMode === "auto_renew"
      ? "nwc_auto_renew"
      : selectData.paymentMode === "btc_onchain"
        ? "btc_btcpay_onchain"
        : "lightning_one_time";

  if (
    selectData.paymentMode === "auto_renew" &&
    (!selectData.nwcString ||
      !validateNWCString(selectData.nwcString) ||
      selectData.acceptRenewal !== "yes")
  ) {
    return {
      success: false,
      error:
        "Review and accept the amount and renewal cadence, then enter your wallet connection.",
      status: 400,
    };
  }
  const invoice = await createPlanInvoice({
    planId: selectData.planId,
    userId: user.id,
    description: planSubscriptionDescription,
    expectedAmountSats: selectData.expectedAmountSats,
    billingCadence: cadence,
    accessDurationMonths: durationMonths,
    billingPaymentMethod,
  });
  if (invoice.invoice === "free_plan")
    return { redirect: "/dashboard?planActivated=true" };

  if (invoice.checkoutKind === "btcpay") {
    trackProductEvent("checkout_btcpay_invoice_created", {
      userId: user.id,
      planId: selectData.planId,
      paymentId: invoice.paymentId,
    });
  }

  if (selectData.paymentMode === "auto_renew" && selectData.nwcString) {
    const immediate = await attemptImmediateNwcPayment({
      userId: user.id,
      planId: selectData.planId,
      nwcString: selectData.nwcString,
      invoice: { invoice: invoice.invoice, paymentId: invoice.paymentId },
    });

    if (!immediate.ok) {
      return {
        success: false,
        error: immediate.error,
        status: immediate.status,
      };
    }

    if (immediate.paid) {
      trackProductEvent("first_payment_succeeded", {
        userId: user.id,
        planId: selectData.planId,
        paymentMode: "auto_renew",
      });
      return {
        success: true,
        paid: true,
        message: "Subscription started with auto-renew enabled.",
      };
    }

    trackProductEvent("first_payment_pending", {
      userId: user.id,
      planId: selectData.planId,
      paymentId: invoice.paymentId,
      paymentMode: "auto_renew",
    });
    return {
      success: false,
      error:
        "Wallet payment is awaiting confirmation. Close this review and check the existing invoice.",
      status: 409,
    };
  }

  return {
    success: true,
    paymentMode: selectData.paymentMode,
    invoice: invoice.invoice,
    paymentHash: invoice.paymentHash,
    amount: invoice.amount,
    paymentId: invoice.paymentId,
    expiresAt: invoice.expiresAt.toISOString(),
    planName: invoice.planName,
    planId: invoice.planId,
    checkoutKind: invoice.checkoutKind ?? "lightning",
  };
}

export async function handlePlansAction(formData: FormData, request: Request) {
  if (currentDeployment().mode === "self-hosted") {
    return data(
      { error: "Subscriptions are unavailable on self-hosted installations." },
      { status: 403 }
    );
  }
  const result = validateFormDataOrRespond(formData, plansActionSchema);
  if (!result.success) {
    return result.response;
  }

  try {
    if (result.data.intent === "check_payment") {
      const user = await requireUser(request);
      return await handleCheckPaymentIntent(result.data.paymentId, user.id);
    }

    return await handleSelectPlanIntent(result.data, request);
  } catch (error) {
    if (error instanceof Response) return error;
    const userForLog = await (async () => {
      try {
        return await requireUser(request);
      } catch {
        return null;
      }
    })();

    logError(error instanceof Error ? error : new Error(String(error)), {
      userId: userForLog?.id,
      planId:
        result.data.intent === "select_plan" ? result.data.planId : undefined,
      message: "Error creating plan invoice",
    });
    const status =
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : 500;
    return {
      error:
        error instanceof Error
          ? error.message
          : "Failed to create payment invoice",
      status,
    };
  }
}
