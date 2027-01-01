import { beforeEach, describe, expect, it, vi } from "vitest";

import { manuallyVerifyPayment } from "~/features/payments/data/payment-manual-verify.server";
import { createPlanInvoice } from "~/features/payments/data/payment-plan-invoice.server";
import {
  getOwnUserSubscription,
  getPlanPriceSats,
} from "~/features/payments/data/payment.queries.server";
import {
  findOpenRenewalPaymentForPeriod,
  claimRenewalWalletCharge,
  clearSubscriptionWalletCharge,
} from "~/features/payments/repositories/subscription-renewal-data.server";
import type * as NwcPayModule from "~/features/payments/services/nwc-user-pay.server";
import {
  assertUserNwcCanPay,
  NwcChargeError,
  payBolt11WithUserNwc,
} from "~/features/payments/services/nwc-user-pay.server";
import {
  chargeAutoRenewSubscription,
  reconcileRenewalPayment,
} from "~/features/payments/services/subscription-renewal-charge.server";

vi.mock("~/features/user", () => ({ touchUserNwcLastUsed: vi.fn() }));
vi.mock("~/features/payments/data/payment-plan-invoice.server", () => ({
  createPlanInvoice: vi.fn(),
}));
vi.mock("~/features/payments/data/payment-manual-verify.server", () => ({
  manuallyVerifyPayment: vi.fn(),
}));
vi.mock("~/features/payments/data/payment.queries.server", () => ({
  getPlanPriceSats: vi.fn(),
  getOwnUserSubscription: vi.fn(),
}));
vi.mock(
  "~/features/payments/repositories/subscription-renewal-data.server",
  () => ({
    findOpenRenewalPaymentForPeriod: vi.fn(),
    claimRenewalWalletCharge: vi.fn(),
    clearSubscriptionWalletCharge: vi.fn(),
  })
);
vi.mock(
  "~/features/payments/services/nwc-user-pay.server",
  async (importOriginal) => ({
    ...(await importOriginal<typeof NwcPayModule>()),
    assertUserNwcCanPay: vi.fn(),
    payBolt11WithUserNwc: vi.fn(),
  })
);

const periodEnd = new Date("2026-12-01T00:00:00Z");
const terms = {
  userId: "buyer",
  nwcUrl: "nwc://wallet",
  subscriptionId: "subscription",
  planId: "creator",
  planName: "Creator",
  periodEnd,
  billingCadence: "monthly",
} as const;
const authorized = {
  id: terms.subscriptionId,
  renewalMode: "fixed_auto_renew",
  renewalPriceSats: 10000,
  planId: terms.planId,
  billingCadence: terms.billingCadence,
  paymentMethod: "nwc_auto_renew",
  currentPeriodEnd: periodEnd,
  cancelAtPeriodEnd: false,
};
const pending = {
  id: "payment",
  status: "PENDING" as const,
  invoice: "test-invoice",
  fixedPrice: true,
  walletChargeStartedAt: null,
  amount: 10000,
  billingCadence: "monthly" as const,
  expiresAt: new Date(Date.now() + 60_000),
  subscriptionId: "subscription",
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("HOSTED_BILLING_PAUSED", "false");
  vi.mocked(getOwnUserSubscription).mockResolvedValue(
    authorized as Awaited<ReturnType<typeof getOwnUserSubscription>>
  );
  vi.mocked(getPlanPriceSats).mockResolvedValue(10000);
  vi.mocked(findOpenRenewalPaymentForPeriod).mockResolvedValue(null);
  vi.mocked(manuallyVerifyPayment).mockResolvedValue({
    success: true,
    paid: true,
    message: "Paid",
  });
  vi.mocked(createPlanInvoice).mockResolvedValue({
    paymentId: "payment",
    invoice: "test-invoice",
    paymentHash: "hash",
    amount: 10000,
    expiresAt: pending.expiresAt,
  });
  vi.mocked(claimRenewalWalletCharge).mockResolvedValue(true);
});

describe("fixed sat automatic renewal", () => {
  it("uses the reviewed amount and the shared invoice path after probing budget", async () => {
    await chargeAutoRenewSubscription(terms);
    expect(assertUserNwcCanPay).toHaveBeenCalledBefore(
      vi.mocked(createPlanInvoice)
    );
    expect(createPlanInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedAmountSats: 10000,
        billingPaymentMethod: "nwc_auto_renew",
        renewal: { subscriptionId: terms.subscriptionId, periodEnd },
      })
    );
    expect(payBolt11WithUserNwc).toHaveBeenCalledExactlyOnceWith(
      terms.nwcUrl,
      "test-invoice"
    );
  });

  it.each([
    { renewalMode: "auto_renew", renewalPriceSats: null },
    { renewalMode: "manual", renewalPriceSats: null },
    { renewalPriceSats: 9999 },
    { cancelAtPeriodEnd: true },
    { billingCadence: "yearly" },
  ])("holds changed, legacy or canceled terms %s", async (override) => {
    vi.mocked(getOwnUserSubscription).mockResolvedValue(
      Object.assign({}, authorized, override)
    );
    await expect(chargeAutoRenewSubscription(terms)).rejects.toThrow(
      "authorize auto-renewal"
    );
    expect(createPlanInvoice).not.toHaveBeenCalled();
    expect(payBolt11WithUserNwc).not.toHaveBeenCalled();
  });

  it("stops before creating an invoice when the wallet budget is exhausted", async () => {
    vi.mocked(assertUserNwcCanPay).mockRejectedValue(
      new NwcChargeError("wallet_rejected", "Budget exhausted")
    );
    await expect(chargeAutoRenewSubscription(terms)).rejects.toThrow(
      "Budget exhausted"
    );
    expect(createPlanInvoice).not.toHaveBeenCalled();
  });

  it.each([
    { fixedPrice: false },
    { walletChargeStartedAt: new Date() },
    { expiresAt: new Date(0) },
  ])(
    "recovers a pending payment without ever sending a duplicate %s",
    async (override) => {
      vi.mocked(findOpenRenewalPaymentForPeriod).mockResolvedValue({
        ...pending,
        ...override,
      });
      vi.mocked(manuallyVerifyPayment).mockResolvedValue({
        success: false,
        paid: false,
        message: "Uncertain",
      });
      await expect(chargeAutoRenewSubscription(terms)).rejects.toThrow(
        "earlier renewal"
      );
      expect(manuallyVerifyPayment).toHaveBeenCalledWith(pending.id);
      expect(createPlanInvoice).not.toHaveBeenCalled();
      expect(payBolt11WithUserNwc).not.toHaveBeenCalled();
    }
  );

  it("reconciles an already paid legacy invoice without charging again", async () => {
    vi.mocked(findOpenRenewalPaymentForPeriod).mockResolvedValue({
      ...pending,
      fixedPrice: false,
    });
    await chargeAutoRenewSubscription(terms);
    expect(manuallyVerifyPayment).toHaveBeenCalledWith(pending.id);
    expect(payBolt11WithUserNwc).not.toHaveBeenCalled();
  });

  it("requires a durable charge claim when workers race or consent changes", async () => {
    vi.mocked(findOpenRenewalPaymentForPeriod).mockResolvedValue(pending);
    vi.mocked(manuallyVerifyPayment).mockResolvedValueOnce({
      success: true,
      paid: false,
      message: "Pending",
    });
    vi.mocked(claimRenewalWalletCharge).mockResolvedValueOnce(false);
    await expect(chargeAutoRenewSubscription(terms)).rejects.toThrow(
      "already submitted or authorization changed"
    );
    expect(payBolt11WithUserNwc).not.toHaveBeenCalled();
    expect(createPlanInvoice).not.toHaveBeenCalled();
  });

  it("reconciles an outstanding invoice while charging is paused", async () => {
    vi.stubEnv("HOSTED_BILLING_PAUSED", "true");
    vi.mocked(findOpenRenewalPaymentForPeriod).mockResolvedValue(pending);
    await expect(
      reconcileRenewalPayment(terms.userId, periodEnd)
    ).resolves.toBe(true);
    expect(manuallyVerifyPayment).toHaveBeenCalledWith(pending.id);
    expect(payBolt11WithUserNwc).not.toHaveBeenCalled();
    vi.mocked(findOpenRenewalPaymentForPeriod).mockResolvedValue(null);
    await expect(chargeAutoRenewSubscription(terms)).rejects.toThrow(
      "charges are paused"
    );
    expect(createPlanInvoice).not.toHaveBeenCalled();
  });

  it("holds an existing fixed invoice when its amount differs from consent", async () => {
    vi.mocked(findOpenRenewalPaymentForPeriod).mockResolvedValue({
      ...pending,
      amount: 11000,
    });
    vi.mocked(manuallyVerifyPayment).mockResolvedValue({
      success: true,
      paid: false,
      message: "Pending",
    });
    await expect(chargeAutoRenewSubscription(terms)).rejects.toThrow(
      "different terms"
    );
    expect(claimRenewalWalletCharge).not.toHaveBeenCalled();
  });

  it("clears the wallet claim only for a definitive rejection", async () => {
    const rejection = new NwcChargeError(
      "wallet_rejected",
      "Wallet budget reached"
    );
    vi.mocked(payBolt11WithUserNwc).mockRejectedValue(rejection);
    await expect(chargeAutoRenewSubscription(terms)).rejects.toBe(rejection);
    expect(clearSubscriptionWalletCharge).toHaveBeenCalledExactlyOnceWith(
      pending.id
    );
    expect(manuallyVerifyPayment).not.toHaveBeenCalled();
  });

  it("holds the claim and verifies the same invoice after an ambiguous wallet response", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(payBolt11WithUserNwc).mockRejectedValue(
        new NwcChargeError("unconfirmed", "Wallet timed out")
      );
      vi.mocked(manuallyVerifyPayment).mockResolvedValue({
        success: false,
        paid: false,
        message: "Pending",
      });
      const attempt = expect(
        chargeAutoRenewSubscription(terms)
      ).rejects.toThrow("Waiting for settlement");
      await vi.runAllTimersAsync();
      await attempt;
      expect(payBolt11WithUserNwc).toHaveBeenCalledOnce();
      expect(manuallyVerifyPayment).toHaveBeenCalledTimes(3);
      expect(vi.mocked(manuallyVerifyPayment).mock.calls).toEqual([
        [pending.id],
        [pending.id],
        [pending.id],
      ]);
      expect(clearSubscriptionWalletCharge).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
