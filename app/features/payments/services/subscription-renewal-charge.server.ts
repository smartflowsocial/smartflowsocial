import { FIXED_AUTO_RENEW_MODE } from "~/features/payments/checkout/hosted-offer";
import { manuallyVerifyPayment } from "~/features/payments/data/payment-manual-verify.server";
import { createPlanInvoice } from "~/features/payments/data/payment-plan-invoice.server";
import {
  getOwnUserSubscription,
  getPlanPriceSats,
} from "~/features/payments/data/payment.queries.server";
import { touchUserNwcLastUsed } from "~/features/user";

import {
  claimRenewalWalletCharge,
  clearSubscriptionWalletCharge,
  findOpenRenewalPaymentForPeriod,
} from "../repositories/subscription-renewal-data.server";

import { hostedBillingPaused } from "./hosted-billing-pause.server";
import {
  assertUserNwcCanPay,
  NwcChargeError,
  payBolt11WithUserNwc,
} from "./nwc-user-pay.server";

export async function reconcileRenewalPayment(
  userId: string,
  periodEnd: Date
): Promise<boolean> {
  const payment = await findOpenRenewalPaymentForPeriod({ userId, periodEnd });
  if (!payment || payment.status === "COMPLETED") return false;
  const verification = await manuallyVerifyPayment(payment.id);
  return verification.paid;
}

export async function chargeAutoRenewSubscription(params: {
  userId: string;
  nwcUrl: string;
  subscriptionId: string;
  planId: string;
  planName: string;
  periodEnd: Date;
  billingCadence: "monthly" | "yearly";
}): Promise<void> {
  const existing = await findOpenRenewalPaymentForPeriod(params);
  if (existing?.status === "COMPLETED") return;
  if (existing && (await manuallyVerifyPayment(existing.id)).paid) return;
  if (
    existing &&
    (!existing.fixedPrice ||
      existing.walletChargeStartedAt ||
      existing.status !== "PENDING" ||
      !existing.expiresAt ||
      existing.expiresAt <= new Date())
  ) {
    throw new NwcChargeError(
      "unconfirmed",
      "An earlier renewal must be resolved before charging again."
    );
  }

  if (hostedBillingPaused()) {
    throw new NwcChargeError("unconfirmed", "Automatic charges are paused.");
  }

  const accessDurationMonths = params.billingCadence === "yearly" ? 12 : 1;
  const amountSats = await getPlanPriceSats({
    planId: params.planId,
    billingCadence: params.billingCadence,
    accessDurationMonths,
    paymentMethod: "nwc_auto_renew",
  });
  const sub = await getOwnUserSubscription(params.userId);
  if (
    !amountSats ||
    sub?.renewalMode !== FIXED_AUTO_RENEW_MODE ||
    sub.renewalPriceSats !== amountSats ||
    sub.planId !== params.planId ||
    sub.billingCadence !== params.billingCadence ||
    sub.paymentMethod !== "nwc_auto_renew" ||
    sub.cancelAtPeriodEnd ||
    sub.currentPeriodEnd?.getTime() !== params.periodEnd.getTime()
  ) {
    throw new NwcChargeError(
      "invoice_failed",
      "Review the current fixed sat price to authorize auto-renewal."
    );
  }
  if (
    existing &&
    (existing.amount !== amountSats ||
      existing.billingCadence !== params.billingCadence)
  ) {
    throw new NwcChargeError(
      "unconfirmed",
      "An earlier renewal has different terms."
    );
  }

  await assertUserNwcCanPay(params.nwcUrl);
  const created = existing
    ? null
    : await createPlanInvoice({
        planId: params.planId,
        userId: params.userId,
        description: `${params.planName} plan renewal`,
        expectedAmountSats: amountSats,
        billingCadence: params.billingCadence,
        accessDurationMonths,
        billingPaymentMethod: "nwc_auto_renew",
        renewal: {
          subscriptionId: params.subscriptionId,
          periodEnd: params.periodEnd,
        },
      });
  const payment = existing ?? {
    id: created!.paymentId,
    invoice: created!.invoice,
  };
  const claimed = await claimRenewalWalletCharge({
    paymentId: payment.id,
    subscriptionId: params.subscriptionId,
    planId: params.planId,
    periodEnd: params.periodEnd,
    billingCadence: params.billingCadence,
    amountSats,
  });
  if (!claimed) {
    throw new NwcChargeError(
      "unconfirmed",
      "Renewal already submitted or authorization changed."
    );
  }

  try {
    await payBolt11WithUserNwc(params.nwcUrl, payment.invoice);
    await touchUserNwcLastUsed(params.userId);
  } catch (error) {
    if (error instanceof NwcChargeError && error.kind === "wallet_rejected") {
      await clearSubscriptionWalletCharge(payment.id);
      throw error;
    }
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    if ((await manuallyVerifyPayment(payment.id)).paid) return;
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new NwcChargeError(
    "unconfirmed",
    "Waiting for settlement of the existing renewal invoice."
  );
}
