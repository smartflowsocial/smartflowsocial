import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  claimCheckoutWalletCharge,
  claimRenewalWalletCharge,
  clearSubscriptionWalletCharge,
  listSubscriptionPaymentsForReconciliation,
  markSubscriptionPaymentReconciled,
} from "~/features/payments/repositories/subscription-renewal-data.server";
import { updateFixedRenewalConsent } from "~/features/settings/repositories/subscription-actions-data.server";

const prisma = vi.hoisted(() => {
  const transaction = {
    $executeRaw: vi.fn(),
    payment: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    subscription: { updateMany: vi.fn() },
  };
  return {
    ...transaction,
    $transaction: vi.fn((run: (tx: typeof transaction) => unknown) =>
      run(transaction)
    ),
  };
});
vi.mock("~/lib/prisma.server", () => ({ prisma }));

const periodEnd = new Date("2027-01-02T00:00:00Z");
const renewal = {
  paymentId: "payment",
  subscriptionId: "subscription",
  planId: "creator",
  amountSats: 10000,
  billingCadence: "monthly",
  periodEnd,
} as const;
const consent = {
  ...renewal,
  userId: "buyer",
  periodStart: new Date("2026-12-02T00:00:00Z"),
  amount: renewal.amountSats,
};

beforeEach(() => vi.clearAllMocks());

describe("billing charge claims and recovery", () => {
  it("binds a checkout claim to the current wallet and disallows linked children", async () => {
    prisma.payment.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await expect(claimCheckoutWalletCharge("payment", 7)).resolves.toBe(true);
    expect(prisma.payment.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: "payment",
        status: "PENDING",
        walletChargeStartedAt: null,
        User: { nwcEnabled: true, isChild: false, nwcAuthorizationVersion: 7 },
      },
      data: {
        walletChargeStartedAt: expect.any(Date) as unknown,
        nwcAuthorizationVersion: 7,
      },
    });
    await expect(claimCheckoutWalletCharge("payment", 6)).resolves.toBe(false);
  });

  it("requires current fixed consent and the unique unsettled invoice before charging", async () => {
    prisma.payment.updateMany.mockResolvedValue({ count: 0 });
    await expect(claimRenewalWalletCharge(renewal)).resolves.toBe(false);
    expect(prisma.payment.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: "payment",
        status: "PENDING",
        walletChargeStartedAt: null,
        Subscription: {
          id: "subscription",
          planId: "creator",
          currentPeriodEnd: periodEnd,
          billingCadence: "monthly",
          paymentMethod: "nwc_auto_renew",
          renewalMode: "fixed_auto_renew",
          renewalPriceSats: 10000,
          cancelAtPeriodEnd: false,
          User: { nwcEnabled: true, isChild: false },
        },
      },
      data: { walletChargeStartedAt: expect.any(Date) as unknown },
    });
  });

  it("samples only pending subscription invoices and preserves a completed row during recovery", async () => {
    prisma.payment.findMany.mockResolvedValue([{ id: "payment" }]);
    await expect(
      listSubscriptionPaymentsForReconciliation(periodEnd)
    ).resolves.toEqual([{ id: "payment" }]);
    expect(prisma.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          purpose: "SUBSCRIPTION",
          status: "PENDING",
        }) as unknown,
        orderBy: { updatedAt: "asc" },
        take: 8,
      })
    );
    await markSubscriptionPaymentReconciled("payment", periodEnd);
    expect(prisma.payment.updateMany).toHaveBeenLastCalledWith({
      where: { id: "payment", status: "PENDING" },
      data: { updatedAt: periodEnd },
    });
    await clearSubscriptionWalletCharge("payment");
    expect(prisma.payment.updateMany).toHaveBeenLastCalledWith({
      where: { id: "payment", status: "PENDING" },
      data: { walletChargeStartedAt: null, nwcAuthorizationVersion: null },
    });
  });

  it("blocks consent while a legacy or submitted charge is unresolved", async () => {
    prisma.payment.findFirst.mockResolvedValue({ id: "legacy" });
    await expect(updateFixedRenewalConsent(consent)).resolves.toBe(0);
    expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
  });

  it("stores the accepted price with the current active subscription term", async () => {
    prisma.payment.findFirst.mockResolvedValue(null);
    prisma.subscription.updateMany.mockResolvedValue({ count: 1 });
    await expect(updateFixedRenewalConsent(consent)).resolves.toBe(1);
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: {
        id: "subscription",
        userId: "buyer",
        planId: "creator",
        status: "ACTIVE",
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        billingCadence: "monthly",
        User: { nwcEnabled: true, encryptedNwc: { not: null }, isChild: false },
      },
      data: {
        renewalMode: "fixed_auto_renew",
        renewalPriceSats: 10000,
        paymentMethod: "nwc_auto_renew",
      },
    });
  });
});
