/**
 * Plans loader data preparation
 * Centralized data fetching for plans page
 */

import { requireUser } from "~/features/auth/session.server";
import {
  campaignCommissionCallout,
  effectiveCampaignFinalizationFeeRateBps,
} from "~/features/payments/campaign-fee-policy";
import {
  countActiveSubscriptionsForPlan,
  getAllPlans,
  getOpenSubscriptionPayment,
  getUserSubscription,
  listActivePlanPricesForPlans,
  PlanBillingModel,
} from "~/features/payments/data";
import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import { parseCommercialPlanType } from "~/features/payments/plan-mapping";
import { isSubscriptionExpiredForUi } from "~/features/payments/types";
import type {
  FounderOfferingPayload,
  PricingPagePlan,
} from "~/features/payments/types/plan-loader.types";
import { yearlySavingsLabel } from "~/features/payments/types/plan-loader.types";
import { getUserNWC } from "~/features/user";
import { featureFlags } from "~/lib/feature-flags.server";

import { isBtcpayConfigured } from "../btcpay.server";

const GRID_CALLOUTS: Record<string, string[]> = {
  free: ["1 account", "10 items scheduled at a time", "1 queue"],
  starter: ["1 account", "50 items scheduled at a time", "2 queues"],
  creator: ["2 accounts", "200 items scheduled at a time", "5 queues"],
  pro: ["5 accounts", "1,000 items scheduled at a time", "15 queues"],
};

function calloutsForPlan(planId: string): string[] {
  const base = GRID_CALLOUTS[planId] ?? [];
  const bps = effectiveCampaignFinalizationFeeRateBps(
    planId,
    currentDeployment()
  );
  return [...base, campaignCommissionCallout(bps, planId)];
}

const FOUNDER_BENEFITS = [
  "Permanent access to the top individual tier",
  "Hosted media and fanout access included",
  "Non-recurring, tied to one account owner",
  "Priority support",
  "Early access to major features",
  "Founder recognition in-product",
  "0% campaign commission",
];

const PLAN_SUBTITLES: Record<string, string> = {
  free: "For one account with a small queue",
  starter: "More room for one account",
  creator: "For up to two accounts",
  pro: "For up to five accounts",
};

function pricingPageDisplayName(planId: string, dbName: string): string {
  if (planId === "starter") return "Starter";
  if (planId === "creator") return "Creator";
  if (planId === "pro") return "Pro";
  return dbName;
}

function toBillingModelString(
  m: PlanBillingModel
): PricingPagePlan["planBillingModel"] {
  switch (m) {
    case PlanBillingModel.free:
      return "free";
    case PlanBillingModel.recurring:
      return "recurring";
    case PlanBillingModel.lifetime:
      return "lifetime";
    case PlanBillingModel.disabled:
      return "disabled";
    default:
      return "recurring";
  }
}

function buildCheckoutPricing(
  planId: string,
  priceIndex: Map<string, number>
): PricingPagePlan["checkoutPricing"] {
  const price = (sku: string) => priceIndex.get(`${planId}:${sku}`) ?? null;
  return {
    nwcAutoRenewMonthlySats: price("monthly:1:nwc_auto_renew"),
    nwcAutoRenewYearlySats: price("yearly:12:nwc_auto_renew"),
    lightningOneTimeMonthlySats: {
      1: price("monthly:1:lightning_one_time"),
      3: price("monthly:3:lightning_one_time"),
      6: price("monthly:6:lightning_one_time"),
    },
    lightningOneTimeYearlySats: price("yearly:12:lightning_one_time"),
    btcOnchainYearlySats: price("yearly:12:btc_btcpay_onchain"),
  };
}

function mapPlanFeatures(plan: {
  features: unknown;
  enableBasicScheduling: boolean;
  enableMultipleQueues: boolean;
  enableBulkScheduling: boolean;
  enableRepostsAndQuotes: boolean;
  enableEngagementFeed: boolean;
  enableGiveaways: boolean;
  enableCommissions: boolean;
  enableLeaderboards: boolean;
  enableAdvancedAnalytics: boolean;
  enableMultiAccountSwitching: boolean;
  enableWolfFilteringAndVortex: boolean;
  enableNativeS3BlossomStorage: boolean;
  enableRelayBlast: boolean;
  enableVisualPerks: boolean;
  enableLifetimeAccess: boolean;
}): Record<string, boolean | string> {
  const features = plan.features as Record<string, boolean | string> | null;
  return {
    basicScheduling:
      features?.["basicScheduling"] ?? plan.enableBasicScheduling,
    multipleQueues: features?.["multipleQueues"] ?? plan.enableMultipleQueues,
    bulkScheduling: features?.["bulkScheduling"] ?? plan.enableBulkScheduling,
    repostsAndQuotes:
      features?.["repostsAndQuotes"] ?? plan.enableRepostsAndQuotes,
    engagementFeed: features?.["engagementFeed"] ?? plan.enableEngagementFeed,
    giveaways: features?.["giveaways"] ?? plan.enableGiveaways,
    commissions:
      features?.["commissions"] ?? (plan.enableCommissions ? "Low" : "High"),
    leaderboards: features?.["leaderboards"] ?? plan.enableLeaderboards,
    advancedAnalytics:
      features?.["advancedAnalytics"] ?? plan.enableAdvancedAnalytics,
    multiAccountSwitching:
      features?.["multiAccountSwitching"] ?? plan.enableMultiAccountSwitching,
    wolfFilteringAndVortex:
      features?.["wolfFilteringAndVortex"] ?? plan.enableWolfFilteringAndVortex,
    nativeS3BlossomStorage:
      features?.["nativeS3BlossomStorage"] ?? plan.enableNativeS3BlossomStorage,
    relayBlast: features?.["relayBlast"] ?? plan.enableRelayBlast,
    visualPerks: features?.["visualPerks"] ?? plan.enableVisualPerks,
    lifetimeAccess: features?.["lifetimeAccess"] ?? plan.enableLifetimeAccess,
  };
}

/**
 * Load plans data
 */
export async function loadPlansData(request: Request) {
  let user = null;
  let currentSubscription = null;
  let nwc: {
    enabled: boolean;
    maskedString?: string;
    lastUsed?: Date | null;
  } | null = null;

  try {
    user = await requireUser(request);
    currentSubscription = await getUserSubscription(user.id);
    nwc = await getUserNWC(user.id);
  } catch {
    // User not logged in - that's okay for viewing plans
  }

  const dbPlans = await getAllPlans();
  const visiblePlans = dbPlans.filter(
    (p) => p.visibleOnPricingPage && parseCommercialPlanType(p.id) !== null
  );

  const founderPlan = visiblePlans.find(
    (p) =>
      p.isSpecialOffering && p.planBillingModel === PlanBillingModel.lifetime
  );

  const mainGridSource = visiblePlans.filter(
    (p) =>
      !p.isSpecialOffering &&
      p.planBillingModel !== PlanBillingModel.lifetime &&
      p.id !== "teams"
  );

  const planIdsForPrices = [
    ...new Set(
      visiblePlans
        .filter(
          (p) =>
            p.planBillingModel === PlanBillingModel.recurring ||
            p.planBillingModel === PlanBillingModel.lifetime
        )
        .map((p) => p.id)
    ),
  ];

  const planPrices = await listActivePlanPricesForPlans(planIdsForPrices);
  const priceIndex = new Map<string, number>();
  for (const row of planPrices) {
    const key = `${row.planId}:${row.billingCadence}:${row.accessDurationMonths}:${row.paymentMethod}`;
    priceIndex.set(key, row.priceSats);
  }

  let seatsClaimed = 0;
  if (founderPlan?.founderSeatCap != null) {
    seatsClaimed = await countActiveSubscriptionsForPlan(founderPlan.id);
  }

  const mapToPricingPagePlan = (plan: (typeof dbPlans)[0]): PricingPagePlan => {
    const features = mapPlanFeatures(plan);
    const isTeams = plan.id === "teams";
    const isRecurring = plan.planBillingModel === PlanBillingModel.recurring;

    const checkoutPricing = buildCheckoutPricing(plan.id, priceIndex);
    const monthlyPriceSats = isRecurring
      ? (checkoutPricing.lightningOneTimeMonthlySats[1] ?? null)
      : null;
    const yearlyPriceSats = isRecurring
      ? checkoutPricing.lightningOneTimeYearlySats
      : null;
    const yearlySavingsNote = yearlySavingsLabel(
      monthlyPriceSats,
      yearlyPriceSats
    );

    const subtitle = PLAN_SUBTITLES[plan.id] ?? plan.description ?? "";

    return {
      id: plan.id,
      name: pricingPageDisplayName(plan.id, plan.name),
      monthlyPriceSats,
      yearlyPriceSats,
      yearlySavingsNote,
      checkoutPricing,
      description: subtitle,
      features,
      planBillingModel: toBillingModelString(plan.planBillingModel),
      purchasable: plan.purchasable,
      isComingSoon: plan.isComingSoon,
      isTeamsPlaceholder: isTeams,
      callouts: calloutsForPlan(plan.id),
    };
  };

  const mainGridPlans: PricingPagePlan[] = mainGridSource.map((plan) =>
    mapToPricingPagePlan(plan)
  );

  // Enforce canonical ordering in the main grid.
  const gridOrder = ["free", "starter", "creator", "pro"] as const;
  mainGridPlans.sort((a, b) => {
    const ai = gridOrder.indexOf(a.id as (typeof gridOrder)[number]);
    const bi = gridOrder.indexOf(b.id as (typeof gridOrder)[number]);
    if (ai === -1 && bi === -1) return a.name.localeCompare(b.name);
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });

  const comparisonTablePlans: PricingPagePlan[] = [...mainGridPlans];

  let founderOffering: FounderOfferingPayload | null = null;
  if (founderPlan?.founderSeatCap != null) {
    const cap = founderPlan.founderSeatCap;
    const remaining = Math.max(0, cap - seatsClaimed);
    const checkoutPricing = buildCheckoutPricing(founderPlan.id, priceIndex);
    const once = checkoutPricing.lightningOneTimeYearlySats;
    founderOffering = {
      id: founderPlan.id,
      name: founderPlan.name,
      description: founderPlan.description ?? "",
      oneTimePriceSats: once,
      seatCap: cap,
      seatsClaimed,
      seatsRemaining: remaining,
      canPurchase: founderPlan.purchasable && once !== null && remaining > 0,
      benefits: FOUNDER_BENEFITS,
      features: mapPlanFeatures(founderPlan),
      checkoutPricing,
    };
  }

  // Same signal as the dashboard "subscription expired" banner. A lapsed row
  // is often UNPAID, PAST_DUE, or CANCELED rather than ACTIVE, and that tier
  // must stay purchasable so the account can renew it.
  const isExpired =
    currentSubscription != null
      ? isSubscriptionExpiredForUi({
          planId: currentSubscription.planId ?? "",
          status: currentSubscription.status,
          currentPeriodEnd: currentSubscription.currentPeriodEnd,
          Plan: currentSubscription.Plan
            ? {
                name: currentSubscription.Plan.name,
                id: currentSubscription.Plan.id,
                enableLifetimeAccess:
                  currentSubscription.Plan.enableLifetimeAccess,
              }
            : undefined,
        })
      : false;

  const openPayment =
    user && !user.isChild
      ? await getOpenSubscriptionPayment(
          user.id,
          currentSubscription?.lastPaymentDate
        )
      : null;

  return {
    mainGridPlans,
    openPayment: openPayment
      ? {
          invoice: openPayment.invoice,
          paymentHash: openPayment.paymentHash,
          paymentId: openPayment.id,
          amount: openPayment.amount,
          amountUsd: openPayment.amountUsd?.toNumber() ?? null,
          expiresAt: openPayment.expiresAt?.toISOString() ?? null,
          checkoutKind: openPayment.btcpayInvoiceId
            ? ("btcpay" as const)
            : ("lightning" as const),
          awaitingSettlement:
            openPayment.walletChargeStartedAt != null ||
            (!openPayment.fixedPrice &&
              openPayment.billingPaymentMethod === "nwc_auto_renew"),
        }
      : null,
    comparisonTablePlans,
    founderOffering,
    user: user ? { id: user.id, isEnabled: user.isEnabled } : null,
    linkedChildAccount: Boolean(user?.isChild),
    nwc: user ? nwc : null,
    subscriptionCheckoutV2Enabled: featureFlags.subscriptionCheckoutV2Enabled,
    btcpayYearlyOnChainEnabled: isBtcpayConfigured(),
    billingCadences: ["monthly", "yearly"] as const,
    manualDurationsByCadence: {
      monthly: [1, 3, 6],
      yearly: [12],
    } as const,
    currentSubscription: currentSubscription
      ? {
          planId: currentSubscription.planId,
          status: currentSubscription.status,
          plan: currentSubscription.Plan?.name,
          isExpired,
        }
      : null,
  };
}
