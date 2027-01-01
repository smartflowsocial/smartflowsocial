import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  isSupportedHostedOffer,
  type HostedOffer,
} from "~/features/payments/checkout/hosted-offer";
import catalog from "~/features/payments/checkout/hosted-prices.v1.json";
import { manuallyVerifyPayment } from "~/features/payments/data/payment-manual-verify.server";
import { createPlanInvoice } from "~/features/payments/data/payment-plan-invoice.server";

const mocks = vi.hoisted(() => {
  const request = vi.fn();
  const validate = vi.fn();
  const tx = {
    $executeRaw: vi.fn(),
    subscription: { findUnique: vi.fn(), count: vi.fn() },
    payment: {
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn<(args: { data: Record<string, unknown> }) => unknown>(),
    },
  };
  return {
    tx,
    request,
    validate,
    plan: vi.fn(),
    price: vi.fn(),
    free: vi.fn(),
    btcpay: vi.fn(),
    env: { OWNER_NWC: "nostr+walletconnect://disposable" },
  };
});

vi.mock("~/lib/prisma.server", () => ({
  prisma: {
    plan: { findUnique: mocks.plan },
    planPrice: { findFirst: mocks.price },
    subscription: mocks.tx.subscription,
    $transaction: (fn: (tx: typeof mocks.tx) => unknown) => fn(mocks.tx),
  },
}));
vi.mock("~/lib/env.server", () => ({ env: mocks.env }));
vi.mock("@getalby/sdk/lnclient", () => ({
  LN: class {
    requestPayment = mocks.request;
  },
  SATS: (sats: number) => ({ sats }),
}));
vi.mock("~/features/referral/bolt11-invoice.server", () => ({
  assertBolt11MatchesAuthorizedAmount: mocks.validate,
}));
vi.mock("~/features/payments/data/payment-free-plan.server", () => ({
  handleFreePlanInvoice: mocks.free,
}));
vi.mock("~/features/payments/data/btcpay-plan-invoice.server", () => ({
  createBtcpayPlanInvoice: mocks.btcpay,
}));
vi.mock("~/features/payments/data/payment-manual-verify.server", () => ({
  manuallyVerifyPayment: vi.fn(),
}));

const methods = [
  "lightning_one_time",
  "nwc_auto_renew",
  "btc_btcpay_onchain",
] as const;
const offers = Object.entries(catalog).flatMap(([planId, amounts]) =>
  Object.entries(amounts).flatMap(([months, sats]) =>
    methods
      .map<HostedOffer & { sats: number }>((paymentMethod) => ({
        planId,
        accessDurationMonths: Number(months),
        billingCadence: months === "12" ? "yearly" : "monthly",
        paymentMethod,
        sats,
      }))
      .filter(isSupportedHostedOffer)
  )
);
const hash = "ab".repeat(32);
const expiresAt = new Date(Date.now() + 1_800_000);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SFS_DEPLOYMENT_MODE", "hosted");
  vi.stubEnv("HOSTED_BILLING_PAUSED", "false");
  mocks.plan.mockResolvedValue({
    id: "creator",
    name: "Creator",
    isActive: true,
    planBillingModel: "recurring",
    price: 99,
  });
  mocks.tx.subscription.findUnique.mockResolvedValue(null);
  mocks.tx.subscription.count.mockResolvedValue(0);
  mocks.tx.payment.count.mockResolvedValue(0);
  mocks.tx.payment.findFirst.mockResolvedValue(null);
  mocks.request.mockResolvedValue({
    invoice: "test-invoice",
    paymentHash: hash,
    onPaid: () => ({ onTimeout: vi.fn() }),
  });
  mocks.validate.mockReturnValue({
    ok: true,
    paymentHash: hash,
    invoice: "test-invoice",
    expiresAtMs: +expiresAt,
  });
  mocks.btcpay.mockImplementation(
    ({ amountSats, paymentId }: { amountSats: number; paymentId: string }) => ({
      amount: amountSats,
      invoice: "https://checkout.invalid/invoice",
      paymentHash: "btcpay:fake",
      paymentId,
      expiresAt,
      btcpayInvoiceId: "fake",
    })
  );
});

describe("fixed hosted subscription invoices", () => {
  it.each(offers)(
    "uses $sats sats for $planId $accessDurationMonths months $paymentMethod",
    async (offer) => {
      mocks.plan.mockResolvedValue({
        id: offer.planId,
        name: offer.planId,
        isActive: true,
      });
      mocks.price.mockResolvedValue({ priceSats: offer.sats, priceUsd: 99 });
      const invoice = await createPlanInvoice({
        userId: "buyer",
        planId: offer.planId,
        billingCadence: offer.billingCadence,
        billingPaymentMethod: offer.paymentMethod,
        accessDurationMonths: offer.accessDurationMonths,
        expectedAmountSats: offer.sats,
      });
      expect(invoice.amount).toBe(offer.sats);
      expect(mocks.tx.payment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          amount: offer.sats,
          fixedPrice: true,
          billingPaymentMethod: offer.paymentMethod,
          expiresAt,
        }) as unknown,
      });
      expect(
        mocks.tx.payment.create.mock.calls[0]?.[0].data
      ).not.toHaveProperty("amountUsd");
      if (offer.paymentMethod === "btc_btcpay_onchain") {
        expect(mocks.btcpay).toHaveBeenCalledWith(
          expect.objectContaining({ amountSats: offer.sats })
        );
        expect(mocks.request).not.toHaveBeenCalled();
      } else {
        expect(mocks.request).toHaveBeenCalledWith(
          { sats: offer.sats },
          expect.anything()
        );
        expect(mocks.validate).toHaveBeenCalledWith({
          invoice: "test-invoice",
          authorizedSats: offer.sats,
        });
      }
    }
  );

  it("activates Free without asking a payment provider", async () => {
    mocks.plan.mockResolvedValue({
      id: "free",
      isActive: true,
      planBillingModel: "free",
    });
    await createPlanInvoice({ userId: "buyer", planId: "free" });
    expect(mocks.free).toHaveBeenCalledWith("buyer", "free", undefined);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("rejects inactive plans, paused paid checkout, and free activations that would replace paid access", async () => {
    mocks.plan.mockResolvedValueOnce(null);
    await expect(
      createPlanInvoice({
        userId: "buyer",
        planId: "creator",
        expectedAmountSats: 10000,
      })
    ).rejects.toThrow("plan is unavailable");
    vi.stubEnv("HOSTED_BILLING_PAUSED", "true");
    await expect(
      createPlanInvoice({
        userId: "buyer",
        planId: "creator",
        expectedAmountSats: 10000,
      })
    ).rejects.toThrow("temporarily paused");
    mocks.plan.mockResolvedValueOnce({
      id: "free",
      isActive: true,
      planBillingModel: "free",
    });
    mocks.tx.subscription.findUnique.mockResolvedValueOnce({
      planId: "creator",
      currentPeriodEnd: expiresAt,
    });
    await expect(
      createPlanInvoice({ userId: "buyer", planId: "free" })
    ).rejects.toThrow("billing settings");
    expect(mocks.free).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("blocks a manual renewal and revalidates automatic approval inside the checkout transaction", async () => {
    mocks.price.mockResolvedValue({ priceSats: 10000 });
    const terms = {
      userId: "buyer",
      planId: "creator",
      expectedAmountSats: 10000,
      renewal: { subscriptionId: "sub", periodEnd: expiresAt },
    };
    await expect(createPlanInvoice(terms)).rejects.toThrow(
      "does not renew automatically"
    );
    mocks.tx.subscription.findUnique.mockResolvedValueOnce({
      id: "sub",
      currentPeriodEnd: expiresAt,
      renewalMode: "fixed_auto_renew",
      renewalPriceSats: 9000,
    });
    await expect(
      createPlanInvoice({ ...terms, billingPaymentMethod: "nwc_auto_renew" })
    ).rejects.toThrow("authorization changed");
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("rejects a provider invoice hash that another payment already uses", async () => {
    mocks.price.mockResolvedValue({ priceSats: 10000 });
    mocks.tx.payment.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "other" });
    await expect(
      createPlanInvoice({
        userId: "buyer",
        planId: "creator",
        expectedAmountSats: 10000,
      })
    ).rejects.toThrow("already in use");
    expect(mocks.tx.payment.create).not.toHaveBeenCalled();
  });

  it("runs verification on the paid notification without granting access from the callback alone", async () => {
    mocks.price.mockResolvedValue({ priceSats: 10000 });
    const onPaid =
      vi.fn<
        (callback: () => void) => { onTimeout: ReturnType<typeof vi.fn> }
      >();
    onPaid.mockReturnValue({ onTimeout: vi.fn() });
    mocks.request.mockResolvedValueOnce({
      invoice: "test-invoice",
      paymentHash: hash,
      onPaid,
    });
    const created = await createPlanInvoice({
      userId: "buyer",
      planId: "creator",
      expectedAmountSats: 10000,
    });
    expect(manuallyVerifyPayment).not.toHaveBeenCalled();
    const paid = onPaid.mock.calls[0]?.[0];
    expect(paid).toBeTypeOf("function");
    paid?.();
    expect(manuallyVerifyPayment).toHaveBeenCalledExactlyOnceWith(
      created.paymentId
    );
  });

  it.each([
    { planId: "teams" },
    { planId: "founder", billingPaymentMethod: "nwc_auto_renew" },
    { accessDurationMonths: 3, billingPaymentMethod: "nwc_auto_renew" },
    { billingPaymentMethod: "btc_btcpay_onchain" },
    { billingCadence: "yearly", accessDurationMonths: 6 },
  ] as const)("rejects an unsupported offer %s", async (offer) => {
    await expect(
      createPlanInvoice({
        userId: "buyer",
        planId: "creator",
        expectedAmountSats: 10000,
        ...offer,
      })
    ).rejects.toThrow("unavailable");
    expect(mocks.price).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("requires a fresh review when price is changed, and rejects absent prices", async () => {
    mocks.price
      .mockResolvedValueOnce({ priceSats: 10000 })
      .mockResolvedValueOnce(null);
    const selection = {
      userId: "buyer",
      planId: "creator",
      expectedAmountSats: 8000,
    };
    await expect(createPlanInvoice(selection)).rejects.toThrow("price changed");
    await expect(createPlanInvoice(selection)).rejects.toThrow("unavailable");
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("rejects provider amount or identity mismatches", async () => {
    mocks.price.mockResolvedValue({ priceSats: 10000 });
    mocks.validate.mockReturnValueOnce({ ok: false });
    const terms = {
      userId: "buyer",
      planId: "creator",
      expectedAmountSats: 10000,
    };
    await expect(createPlanInvoice(terms)).rejects.toThrow("Failed to create");
    mocks.validate.mockReturnValue({ ok: true, paymentHash: "ca".repeat(32) });
    await expect(createPlanInvoice(terms)).rejects.toThrow("Failed to create");
    expect(mocks.tx.payment.create).not.toHaveBeenCalled();
  });

  it("does not return an invoice if the provider or payment write fails", async () => {
    mocks.price.mockResolvedValue({ priceSats: 10000 });
    mocks.request.mockRejectedValueOnce(new Error("network error"));
    mocks.tx.payment.create.mockRejectedValueOnce(new Error("write failed"));
    const terms = {
      userId: "buyer",
      planId: "creator",
      expectedAmountSats: 10000,
    };
    await expect(createPlanInvoice(terms)).rejects.toThrow(
      "temporarily unavailable"
    );
    await expect(createPlanInvoice(terms)).rejects.toThrow("write failed");
  });

  it("blocks duplicates while an invoice is unresolved", async () => {
    mocks.price.mockResolvedValue({ priceSats: 10000 });
    mocks.tx.payment.findFirst.mockResolvedValue({ id: "earlier" });
    await expect(
      createPlanInvoice({
        userId: "buyer",
        planId: "creator",
        expectedAmountSats: 10000,
      })
    ).rejects.toThrow("earlier checkout");
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("counts reserved Founder seats and blocks a second lifetime purchase", async () => {
    mocks.plan.mockResolvedValue({
      id: "founder",
      isActive: true,
      founderSeatCap: 21,
    });
    mocks.price.mockResolvedValue({ priceSats: 1000000 });
    mocks.tx.subscription.count.mockResolvedValue(20);
    mocks.tx.payment.count.mockResolvedValue(1);
    const terms = {
      userId: "buyer",
      planId: "founder",
      billingCadence: "yearly",
      expectedAmountSats: 1000000,
    } as const;
    await expect(createPlanInvoice(terms)).rejects.toThrow(
      "claimed or reserved"
    );
    mocks.tx.subscription.findUnique.mockResolvedValue({
      status: "ACTIVE",
      Plan: { enableLifetimeAccess: true },
    });
    await expect(createPlanInvoice(terms)).rejects.toThrow(
      "already has lifetime"
    );
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("does not require or contact billing providers when self-hosted", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "self_hosted");
    await expect(
      createPlanInvoice({
        userId: "buyer",
        planId: "pro",
        expectedAmountSats: 25000,
      })
    ).rejects.toThrow("Hosted checkout is unavailable");
    expect(mocks.plan).not.toHaveBeenCalled();
    expect(mocks.btcpay).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });
});
