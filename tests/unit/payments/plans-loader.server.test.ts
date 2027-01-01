// @ts-nocheck -- mocked collaborators are narrower than the production types.
import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  plan: { findMany: vi.fn() },
  planPrice: { findMany: vi.fn() },
  subscription: { count: vi.fn(), findUnique: vi.fn() },
  user: { findUnique: vi.fn() },
}));

const paymentsData = vi.hoisted(() => ({
  PlanBillingModel: {
    free: "free",
    recurring: "recurring",
    lifetime: "lifetime",
    disabled: "disabled",
  },
  countActiveSubscriptionsForPlan: vi.fn(),
  getAllPlans: vi.fn(),
  getOpenSubscriptionPayment: vi.fn(),
  getUserSubscription: vi.fn(),
  listActivePlanPricesForPlans: vi.fn(),
}));

const session = vi.hoisted(() => ({
  requireUser: vi.fn(),
}));

const userApi = vi.hoisted(() => ({
  getUserNWC: vi.fn(),
}));

const flags = vi.hoisted(() => ({
  featureFlags: {
    subscriptionCheckoutV2Enabled: true,
  },
}));

vi.mock("~/lib/prisma.server", () => ({ prisma: prismaMock }));
vi.mock("~/features/payments/data", () => paymentsData);
vi.mock("~/features/auth/session.server", () => session);
vi.mock("~/features/user", () => userApi);
vi.mock("~/lib/feature-flags.server", () => flags);

import { loadPlansData } from "~/features/payments/services/plans-loader.server";

const FREE_CALLOUTS = ["1 account", "10 items scheduled at a time", "1 queue"];
const STARTER_CALLOUTS = [
  "1 account",
  "50 items scheduled at a time",
  "2 queues",
];
const CREATOR_CALLOUTS = [
  "2 accounts",
  "200 items scheduled at a time",
  "5 queues",
];
const PRO_CALLOUTS = [
  "5 accounts",
  "1,000 items scheduled at a time",
  "15 queues",
];
const FOUNDER_BENEFITS = [
  "Permanent access to the top individual tier",
  "Hosted media and fanout access included",
  "Non-recurring, tied to one account owner",
  "Priority support",
  "Early access to major features",
  "Founder recognition in-product",
  "0% campaign commission",
];

const FLAG_DEFAULTS = {
  enableAdvancedAnalytics: false,
  enableBasicScheduling: false,
  enableBulkScheduling: false,
  enableCommissions: false,
  enableEngagementFeed: false,
  enableGiveaways: false,
  enableLeaderboards: false,
  enableLifetimeAccess: false,
  enableMultiAccountSwitching: false,
  enableMultipleQueues: false,
  enableNativeS3BlossomStorage: false,
  enableRelayBlast: false,
  enableRepostsAndQuotes: false,
  enableVisualPerks: false,
  enableWolfFilteringAndVortex: false,
};

interface PlanFixture {
  description: string | null;
  enableAdvancedAnalytics: boolean;
  enableBasicScheduling: boolean;
  enableBulkScheduling: boolean;
  enableCommissions: boolean;
  enableEngagementFeed: boolean;
  enableGiveaways: boolean;
  enableLeaderboards: boolean;
  enableLifetimeAccess: boolean;
  enableMultiAccountSwitching: boolean;
  enableMultipleQueues: boolean;
  enableNativeS3BlossomStorage: boolean;
  enableRelayBlast: boolean;
  enableRepostsAndQuotes: boolean;
  enableVisualPerks: boolean;
  enableWolfFilteringAndVortex: boolean;
  features: Record<string, boolean | string> | null;
  founderSeatCap: number | null;
  id: string;
  isComingSoon: boolean;
  isSpecialOffering: boolean;
  name: string;
  planBillingModel: string;
  price: number;
  purchasable: boolean;
  visibleOnPricingPage: boolean;
}

function makePlan(
  overrides: Partial<PlanFixture> & { id: string }
): PlanFixture {
  return {
    id: overrides.id,
    name: overrides.id,
    price: 0,
    description: null,
    features: null,
    visibleOnPricingPage: true,
    isSpecialOffering: false,
    planBillingModel: paymentsData.PlanBillingModel.recurring,
    purchasable: true,
    isComingSoon: false,
    founderSeatCap: null,
    ...FLAG_DEFAULTS,
    ...overrides,
  };
}

function priceRow(
  planId: string,
  billingCadence: "monthly" | "yearly",
  accessDurationMonths: number,
  paymentMethod: "nwc_auto_renew" | "lightning_one_time" | "btc_btcpay_onchain",
  priceSats: number
) {
  return {
    planId,
    billingCadence,
    accessDurationMonths,
    paymentMethod,
    priceSats,
  };
}

function plansRequest(): Request {
  return new Request("https://smartflow.social/plans");
}

function requirePlan<T extends { id: string }>(
  plans: readonly T[],
  id: string
): T {
  const plan = plans.find((item) => item.id === id);
  if (!plan) {
    throw new Error(`Missing plan ${id}`);
  }
  return plan;
}

function expectCallouts(callouts: string[], base: string[]): void {
  expect(callouts.slice(0, base.length)).toEqual(base);
  const commission = callouts[base.length];
  if (commission === undefined) {
    throw new Error("missing commission callout");
  }
  expect(commission).toMatch(
    /% (fee on Lightning campaign prize pools|campaign commission)$/
  );
  expect(callouts).toHaveLength(base.length + 1);
}

describe("loadPlansData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    flags.featureFlags.subscriptionCheckoutV2Enabled = true;
    session.requireUser.mockRejectedValue(new Error("Unauthorized"));
    paymentsData.getAllPlans.mockResolvedValue([]);
    paymentsData.getOpenSubscriptionPayment.mockResolvedValue(null);
    paymentsData.getUserSubscription.mockResolvedValue(null);
    paymentsData.listActivePlanPricesForPlans.mockResolvedValue([]);
    paymentsData.countActiveSubscriptionsForPlan.mockResolvedValue(0);
    userApi.getUserNWC.mockResolvedValue(null);
  });

  it("returns an empty public catalog when nobody is signed in", async () => {
    const request = plansRequest();
    const data = await loadPlansData(request);

    expect(data).toEqual({
      mainGridPlans: [],
      openPayment: null,
      comparisonTablePlans: [],
      founderOffering: null,
      user: null,
      linkedChildAccount: false,
      nwc: null,
      subscriptionCheckoutV2Enabled: true,
      btcpayYearlyOnChainEnabled: false,
      billingCadences: ["monthly", "yearly"],
      manualDurationsByCadence: {
        monthly: [1, 3, 6],
        yearly: [12],
      },
      currentSubscription: null,
    });
    expect(session.requireUser).toHaveBeenCalledWith(request);
    expect(paymentsData.getUserSubscription).not.toHaveBeenCalled();
    expect(userApi.getUserNWC).not.toHaveBeenCalled();
    expect(paymentsData.listActivePlanPricesForPlans).toHaveBeenCalledWith([]);
    expect(paymentsData.countActiveSubscriptionsForPlan).not.toHaveBeenCalled();
  });

  it("returns only catalog prices and never derives missing offers from historical dollars", async () => {
    paymentsData.getAllPlans.mockResolvedValue([
      makePlan({ id: "pro", price: 199 }),
      makePlan({ id: "free", planBillingModel: "free", purchasable: false }),
      makePlan({
        id: "teams",
        planBillingModel: "disabled",
        purchasable: false,
      }),
      makePlan({ id: "starter", price: 99 }),
      makePlan({ id: "creator", price: 1 }),
      makePlan({
        id: "founder",
        price: 899,
        planBillingModel: "lifetime",
        isSpecialOffering: true,
        founderSeatCap: 21,
      }),
    ]);
    paymentsData.listActivePlanPricesForPlans.mockResolvedValue([
      priceRow("creator", "monthly", 1, "nwc_auto_renew", 10000),
      priceRow("creator", "monthly", 1, "lightning_one_time", 10000),
      priceRow("creator", "monthly", 6, "lightning_one_time", 60000),
      priceRow("creator", "yearly", 12, "lightning_one_time", 100000),
      priceRow("founder", "yearly", 12, "lightning_one_time", 1000000),
    ]);
    paymentsData.countActiveSubscriptionsForPlan.mockResolvedValue(4);
    const data = await loadPlansData(plansRequest());
    expect(data.mainGridPlans.map((plan) => plan.id)).toEqual([
      "free",
      "starter",
      "creator",
      "pro",
    ]);
    expect(data.comparisonTablePlans).toEqual(data.mainGridPlans);
    const creator = requirePlan(data.mainGridPlans, "creator");
    expect(creator).toMatchObject({
      monthlyPriceSats: 10000,
      yearlyPriceSats: 100000,
      yearlySavingsNote: "12 months for the price of 10",
      checkoutPricing: {
        nwcAutoRenewMonthlySats: 10000,
        nwcAutoRenewYearlySats: null,
        lightningOneTimeMonthlySats: { 1: 10000, 3: null, 6: 60000 },
        lightningOneTimeYearlySats: 100000,
        btcOnchainYearlySats: null,
      },
    });
    const starter = requirePlan(data.mainGridPlans, "starter");
    expect(starter.monthlyPriceSats).toBeNull();
    expect(starter.yearlyPriceSats).toBeNull();
    expectCallouts(
      requirePlan(data.mainGridPlans, "free").callouts,
      FREE_CALLOUTS
    );
    expectCallouts(starter.callouts, STARTER_CALLOUTS);
    expectCallouts(creator.callouts, CREATOR_CALLOUTS);
    expectCallouts(
      requirePlan(data.mainGridPlans, "pro").callouts,
      PRO_CALLOUTS
    );
    expect(data.founderOffering).toMatchObject({
      oneTimePriceSats: 1000000,
      seatCap: 21,
      seatsClaimed: 4,
      seatsRemaining: 17,
      benefits: FOUNDER_BENEFITS,
      canPurchase: true,
    });
  });

  it("returns a signed-in user who has no subscription", async () => {
    const nwc = {
      enabled: true,
      maskedString: "nostr+walletconnect://****",
      lastUsed: null,
    };
    session.requireUser.mockResolvedValue({
      id: "user-1",
      isEnabled: true,
      isChild: false,
    });
    userApi.getUserNWC.mockResolvedValue(nwc);

    const data = await loadPlansData(plansRequest());

    expect(data.user).toEqual({ id: "user-1", isEnabled: true });
    expect(data.linkedChildAccount).toBe(false);
    expect(data.nwc).toEqual(nwc);
    expect(data.currentSubscription).toBeNull();
    expect(paymentsData.getUserSubscription).toHaveBeenCalledWith("user-1");
    expect(userApi.getUserNWC).toHaveBeenCalledWith("user-1");
  });

  it.each([
    {
      fixedPrice: false,
      walletChargeStartedAt: null,
      billingPaymentMethod: "nwc_auto_renew",
      btcpayInvoiceId: null,
      amountUsd: { toNumber: () => 39 },
      checkoutKind: "lightning",
      awaitingSettlement: true,
    },
    {
      fixedPrice: true,
      walletChargeStartedAt: new Date("2027-01-01"),
      billingPaymentMethod: "lightning_one_time",
      btcpayInvoiceId: null,
      amountUsd: null,
      checkoutKind: "lightning",
      awaitingSettlement: true,
    },
    {
      fixedPrice: true,
      walletChargeStartedAt: null,
      billingPaymentMethod: "btc_btcpay_onchain",
      btcpayInvoiceId: "provider-invoice",
      amountUsd: null,
      checkoutKind: "btcpay",
      awaitingSettlement: false,
    },
  ])(
    "presents the original amount and recovery state for an open $checkoutKind invoice",
    async (fixture) => {
      const lastPaymentDate = new Date("2026-11-01");
      const expiresAt = new Date("2027-01-02");
      session.requireUser.mockResolvedValue({ id: "buyer", isChild: false });
      paymentsData.getUserSubscription.mockResolvedValue({
        planId: "starter",
        status: "ACTIVE",
        lastPaymentDate,
      });
      paymentsData.getOpenSubscriptionPayment.mockResolvedValue({
        id: "payment",
        invoice: "provider checkout",
        paymentHash: "test-hash",
        amount: 50000,
        expiresAt,
        ...fixture,
      });
      const data = await loadPlansData(plansRequest());
      expect(
        paymentsData.getOpenSubscriptionPayment
      ).toHaveBeenCalledExactlyOnceWith("buyer", lastPaymentDate);
      expect(data.openPayment).toEqual({
        paymentId: "payment",
        invoice: "provider checkout",
        paymentHash: "test-hash",
        amount: 50000,
        amountUsd: fixture.amountUsd?.toNumber() ?? null,
        expiresAt: expiresAt.toISOString(),
        checkoutKind: fixture.checkoutKind,
        awaitingSettlement: fixture.awaitingSettlement,
      });
    }
  );

  it("returns a linked child with an active subscription", async () => {
    const periodEnd = new Date("2099-06-01T00:00:00.000Z");
    session.requireUser.mockResolvedValue({
      id: "user-child",
      isEnabled: false,
      isChild: true,
    });
    userApi.getUserNWC.mockResolvedValue({
      enabled: false,
      maskedString: "mask",
      lastUsed: null,
    });
    paymentsData.getUserSubscription.mockResolvedValue({
      planId: "creator",
      status: "ACTIVE",
      currentPeriodEnd: periodEnd,
      Plan: {
        name: "Creator",
        id: "creator",
        enableLifetimeAccess: false,
      },
    });

    const data = await loadPlansData(plansRequest());

    expect(data.user).toEqual({ id: "user-child", isEnabled: false });
    expect(data.linkedChildAccount).toBe(true);
    expect(data.nwc).toEqual({
      enabled: false,
      maskedString: "mask",
      lastUsed: null,
    });
    expect(data.currentSubscription).toEqual({
      planId: "creator",
      status: "ACTIVE",
      plan: "Creator",
      isExpired: false,
    });
  });

  it("marks elapsed and lapsed subscriptions expired and keeps lifetime access current", async () => {
    session.requireUser.mockResolvedValue({
      id: "user-1",
      isEnabled: true,
      isChild: false,
    });
    const past = new Date("2000-01-01T00:00:00.000Z");

    paymentsData.getUserSubscription.mockResolvedValueOnce({
      planId: "starter",
      status: "ACTIVE",
      currentPeriodEnd: past,
    });
    const expired = await loadPlansData(plansRequest());
    expect(expired.currentSubscription).toEqual({
      planId: "starter",
      status: "ACTIVE",
      plan: undefined,
      isExpired: true,
    });

    paymentsData.getUserSubscription.mockResolvedValueOnce({
      planId: "founder",
      status: "ACTIVE",
      currentPeriodEnd: past,
      Plan: {
        name: "Founder",
        id: "founder",
        enableLifetimeAccess: true,
      },
    });
    const lifetime = await loadPlansData(plansRequest());
    expect(lifetime.currentSubscription).toEqual({
      planId: "founder",
      status: "ACTIVE",
      plan: "Founder",
      isExpired: false,
    });

    paymentsData.getUserSubscription.mockResolvedValueOnce({
      planId: "pro",
      status: "CANCELED",
      currentPeriodEnd: past,
      Plan: { name: "Pro", id: "pro", enableLifetimeAccess: false },
    });
    const canceled = await loadPlansData(plansRequest());
    expect(canceled.currentSubscription?.isExpired).toBe(true);

    paymentsData.getUserSubscription.mockResolvedValueOnce({
      planId: "creator",
      status: "UNPAID",
      currentPeriodEnd: past,
      Plan: { name: "Creator", id: "creator", enableLifetimeAccess: false },
    });
    const unpaid = await loadPlansData(plansRequest());
    expect(unpaid.currentSubscription).toEqual({
      planId: "creator",
      status: "UNPAID",
      plan: "Creator",
      isExpired: true,
    });

    paymentsData.getUserSubscription.mockResolvedValueOnce({
      planId: "starter",
      status: "PAST_DUE",
      currentPeriodEnd: past,
      Plan: { name: "Starter", id: "starter", enableLifetimeAccess: false },
    });
    const pastDue = await loadPlansData(plansRequest());
    expect(pastDue.currentSubscription?.isExpired).toBe(true);

    paymentsData.getUserSubscription.mockResolvedValueOnce({
      planId: "pro",
      status: "ACTIVE",
      currentPeriodEnd: null,
      Plan: { name: "Pro", id: "pro" },
    });
    const openEnded = await loadPlansData(plansRequest());
    expect(openEnded.currentSubscription?.isExpired).toBe(false);

    paymentsData.getUserSubscription.mockResolvedValueOnce({
      planId: "pro",
      status: "ACTIVE",
      currentPeriodEnd: "",
      Plan: { name: "Pro", id: "pro", enableLifetimeAccess: false },
    });
    const blankEnd = await loadPlansData(plansRequest());
    expect(blankEnd.currentSubscription?.isExpired).toBe(false);
  });

  it("hides a founder offer without a seat cap and closes a sold-out offer", async () => {
    paymentsData.getAllPlans.mockResolvedValueOnce([
      makePlan({
        id: "founder",
        name: "Founder",
        price: 499,
        planBillingModel: paymentsData.PlanBillingModel.lifetime,
        isSpecialOffering: true,
        founderSeatCap: null,
      }),
    ]);
    const uncapped = await loadPlansData(plansRequest());
    expect(uncapped.founderOffering).toBeNull();
    expect(paymentsData.countActiveSubscriptionsForPlan).not.toHaveBeenCalled();

    paymentsData.getAllPlans.mockResolvedValueOnce([
      makePlan({
        id: "founder",
        name: "Founder",
        description: "Limited seats",
        price: 499,
        planBillingModel: paymentsData.PlanBillingModel.lifetime,
        isSpecialOffering: true,
        founderSeatCap: 3,
        purchasable: true,
      }),
    ]);
    paymentsData.countActiveSubscriptionsForPlan.mockResolvedValueOnce(3);
    const soldOut = await loadPlansData(plansRequest());
    expect(soldOut.founderOffering).toMatchObject({
      description: "Limited seats",
      seatCap: 3,
      seatsClaimed: 3,
      seatsRemaining: 0,
      canPurchase: false,
    });

    paymentsData.getAllPlans.mockResolvedValueOnce([
      makePlan({
        id: "founder",
        name: "Founder",
        price: 499,
        planBillingModel: paymentsData.PlanBillingModel.lifetime,
        isSpecialOffering: true,
        founderSeatCap: 5,
        purchasable: false,
      }),
    ]);
    paymentsData.countActiveSubscriptionsForPlan.mockResolvedValueOnce(1);
    const unpurchasable = await loadPlansData(plansRequest());
    expect(unpurchasable.founderOffering).toMatchObject({
      seatsRemaining: 4,
      canPurchase: false,
    });
  });

  it("keeps the signed-in user when subscription or wallet lookup throws", async () => {
    session.requireUser.mockResolvedValue({
      id: "user-1",
      isEnabled: true,
      isChild: false,
    });
    paymentsData.getUserSubscription.mockRejectedValueOnce(
      new Error("sub down")
    );
    const subscriptionFailed = await loadPlansData(plansRequest());
    expect(subscriptionFailed.user).toEqual({ id: "user-1", isEnabled: true });
    expect(subscriptionFailed.currentSubscription).toBeNull();
    expect(subscriptionFailed.nwc).toBeNull();
    expect(userApi.getUserNWC).not.toHaveBeenCalled();

    paymentsData.getUserSubscription.mockResolvedValueOnce({
      planId: "pro",
      status: "ACTIVE",
      currentPeriodEnd: new Date("2099-01-01T00:00:00.000Z"),
      Plan: { name: "Pro", id: "pro", enableLifetimeAccess: false },
    });
    userApi.getUserNWC.mockRejectedValueOnce(new Error("nwc down"));
    const walletFailed = await loadPlansData(plansRequest());
    expect(walletFailed.user).toEqual({ id: "user-1", isEnabled: true });
    expect(walletFailed.currentSubscription).toEqual({
      planId: "pro",
      status: "ACTIVE",
      plan: "Pro",
      isExpired: false,
    });
    expect(walletFailed.nwc).toBeNull();
  });

  it("reports the checkout flag from feature flags", async () => {
    flags.featureFlags.subscriptionCheckoutV2Enabled = false;

    const data = await loadPlansData(plansRequest());

    expect(data.subscriptionCheckoutV2Enabled).toBe(false);
    expect(data.btcpayYearlyOnChainEnabled).toBe(false);
  });

  it("rejects when the plan catalog, prices, or seat count throw", async () => {
    paymentsData.getAllPlans.mockRejectedValueOnce(new Error("plans down"));
    await expect(loadPlansData(plansRequest())).rejects.toThrow("plans down");

    paymentsData.getAllPlans.mockResolvedValueOnce([
      makePlan({
        id: "starter",
        planBillingModel: paymentsData.PlanBillingModel.recurring,
      }),
    ]);
    paymentsData.listActivePlanPricesForPlans.mockRejectedValueOnce(
      new Error("prices down")
    );
    await expect(loadPlansData(plansRequest())).rejects.toThrow("prices down");

    paymentsData.getAllPlans.mockResolvedValueOnce([
      makePlan({
        id: "founder",
        price: 100,
        planBillingModel: paymentsData.PlanBillingModel.lifetime,
        isSpecialOffering: true,
        founderSeatCap: 5,
      }),
    ]);
    paymentsData.listActivePlanPricesForPlans.mockResolvedValueOnce([]);
    paymentsData.countActiveSubscriptionsForPlan.mockRejectedValueOnce(
      new Error("count down")
    );
    await expect(loadPlansData(plansRequest())).rejects.toThrow("count down");
  });
});
