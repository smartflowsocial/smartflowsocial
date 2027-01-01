import { PrismaPg } from "@prisma/adapter-pg";
import { PlanBillingModel, PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import hostedPrices from "../app/features/payments/checkout/hosted-prices.v1.json";

const databaseUrl = process.env["DATABASE_URL"]?.trim();
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required to run prisma seed");
}

const pool = new Pool({
  connectionString: databaseUrl,
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

const prisma = new PrismaClient({
  adapter: new PrismaPg(pool),
  log:
    process.env["NODE_ENV"] === "development" ? ["warn", "error"] : ["error"],
});

async function disconnectSeedClient(): Promise<void> {
  try {
    await prisma.$disconnect();
  } finally {
    await pool.end();
  }
}

type SeedPlan = {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
  planBillingModel: PlanBillingModel;
  purchasable: boolean;
  visibleOnPricingPage: boolean;
  isComingSoon: boolean;
  isSpecialOffering: boolean;
  founderSeatCap: number | null;
  features: Record<string, boolean | string>;
  maxPostsPerMonth: number | null;
  maxQueueTypes: number | null;
  maxTemplates: number | null;
  maxLongFormPosts: number | null;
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
};

async function main() {
  console.log("🌱 Starting seed...");

  const plans: SeedPlan[] = [
    {
      id: "free",
      name: "Free",
      description: "Learn the system",
      sortOrder: 10,
      planBillingModel: PlanBillingModel.free,
      purchasable: false,
      visibleOnPricingPage: true,
      isComingSoon: false,
      isSpecialOffering: false,
      founderSeatCap: null,
      features: {
        basicScheduling: true,
        multipleQueues: false,
        bulkScheduling: true,
        repostsAndQuotes: false,
        engagementFeed: false,
        giveaways: true,
        commissions: "High",
        leaderboards: false,
        advancedAnalytics: false,
        multiAccountSwitching: false,
        wolfFilteringAndVortex: false,
        nativeS3BlossomStorage: false,
        relayBlast: false,
        visualPerks: false,
        lifetimeAccess: false,
      },
      maxPostsPerMonth: 10,
      maxQueueTypes: 1,
      maxTemplates: 3,
      maxLongFormPosts: 2,
      enableBasicScheduling: true,
      enableMultipleQueues: false,
      enableBulkScheduling: true,
      enableRepostsAndQuotes: false,
      enableEngagementFeed: false,
      enableGiveaways: true,
      enableCommissions: false,
      enableLeaderboards: false,
      enableAdvancedAnalytics: false,
      enableMultiAccountSwitching: false,
      enableWolfFilteringAndVortex: false,
      enableNativeS3BlossomStorage: false,
      enableRelayBlast: false,
      enableVisualPerks: false,
      enableLifetimeAccess: false,
    },
    {
      id: "starter",
      name: "Starter",
      description: "Start running consistent paid workflows",
      sortOrder: 20,
      planBillingModel: PlanBillingModel.recurring,
      purchasable: true,
      visibleOnPricingPage: true,
      isComingSoon: false,
      isSpecialOffering: false,
      founderSeatCap: null,
      features: {
        basicScheduling: true,
        multipleQueues: true,
        bulkScheduling: true,
        repostsAndQuotes: true,
        engagementFeed: true,
        giveaways: true,
        commissions: "Medium",
        leaderboards: true,
        advancedAnalytics: false,
        multiAccountSwitching: false,
        wolfFilteringAndVortex: "Basic",
        nativeS3BlossomStorage: true,
        relayBlast: false,
        visualPerks: false,
        lifetimeAccess: false,
      },
      maxPostsPerMonth: 100,
      maxQueueTypes: 2,
      maxTemplates: 20,
      maxLongFormPosts: 10,
      enableBasicScheduling: true,
      enableMultipleQueues: true,
      enableBulkScheduling: true,
      enableRepostsAndQuotes: true,
      enableEngagementFeed: true,
      enableGiveaways: true,
      enableCommissions: false,
      enableLeaderboards: true,
      enableAdvancedAnalytics: false,
      enableMultiAccountSwitching: false,
      enableWolfFilteringAndVortex: true,
      enableNativeS3BlossomStorage: true,
      enableRelayBlast: false,
      enableVisualPerks: false,
      enableLifetimeAccess: false,
    },
    {
      id: "creator",
      name: "Creator",
      description: "Run your content properly",
      sortOrder: 30,
      planBillingModel: PlanBillingModel.recurring,
      purchasable: true,
      visibleOnPricingPage: true,
      isComingSoon: false,
      isSpecialOffering: false,
      founderSeatCap: null,
      features: {
        basicScheduling: true,
        multipleQueues: true,
        bulkScheduling: true,
        repostsAndQuotes: true,
        engagementFeed: true,
        giveaways: true,
        commissions: "Medium",
        leaderboards: true,
        advancedAnalytics: false,
        multiAccountSwitching: false,
        wolfFilteringAndVortex: "Basic",
        nativeS3BlossomStorage: true,
        relayBlast: false,
        visualPerks: false,
        lifetimeAccess: false,
      },
      maxPostsPerMonth: 100,
      maxQueueTypes: 5,
      maxTemplates: 20,
      maxLongFormPosts: 10,
      enableBasicScheduling: true,
      enableMultipleQueues: true,
      enableBulkScheduling: true,
      enableRepostsAndQuotes: true,
      enableEngagementFeed: true,
      enableGiveaways: true,
      enableCommissions: false,
      enableLeaderboards: true,
      enableAdvancedAnalytics: false,
      enableMultiAccountSwitching: false,
      enableWolfFilteringAndVortex: true,
      enableNativeS3BlossomStorage: true,
      enableRelayBlast: false,
      enableVisualPerks: false,
      enableLifetimeAccess: false,
    },
    {
      id: "pro",
      name: "Pro",
      description: "Operate at full power",
      sortOrder: 40,
      planBillingModel: PlanBillingModel.recurring,
      purchasable: true,
      visibleOnPricingPage: true,
      isComingSoon: false,
      isSpecialOffering: false,
      founderSeatCap: null,
      features: {
        basicScheduling: true,
        multipleQueues: true,
        bulkScheduling: true,
        repostsAndQuotes: true,
        engagementFeed: true,
        giveaways: true,
        commissions: "Low",
        leaderboards: true,
        advancedAnalytics: true,
        multiAccountSwitching: true,
        wolfFilteringAndVortex: true,
        nativeS3BlossomStorage: true,
        relayBlast: true,
        visualPerks: false,
        lifetimeAccess: false,
      },
      maxPostsPerMonth: 500,
      maxQueueTypes: 15,
      maxTemplates: 50,
      maxLongFormPosts: 25,
      enableBasicScheduling: true,
      enableMultipleQueues: true,
      enableBulkScheduling: true,
      enableRepostsAndQuotes: true,
      enableEngagementFeed: true,
      enableGiveaways: true,
      enableCommissions: false,
      enableLeaderboards: true,
      enableAdvancedAnalytics: true,
      enableMultiAccountSwitching: true,
      enableWolfFilteringAndVortex: true,
      enableNativeS3BlossomStorage: true,
      enableRelayBlast: true,
      enableVisualPerks: false,
      enableLifetimeAccess: false,
    },
    {
      id: "teams",
      name: "Teams",
      description: "Built for collaborative publishing",
      sortOrder: 50,
      planBillingModel: PlanBillingModel.disabled,
      purchasable: false,
      visibleOnPricingPage: false,
      isComingSoon: true,
      isSpecialOffering: false,
      founderSeatCap: null,
      features: {
        basicScheduling: true,
        multipleQueues: true,
        bulkScheduling: true,
        repostsAndQuotes: true,
        engagementFeed: true,
        giveaways: true,
        commissions: "Low",
        leaderboards: true,
        advancedAnalytics: true,
        multiAccountSwitching: true,
        wolfFilteringAndVortex: true,
        nativeS3BlossomStorage: true,
        relayBlast: true,
        visualPerks: false,
        lifetimeAccess: false,
      },
      maxPostsPerMonth: null,
      maxQueueTypes: null,
      maxTemplates: null,
      maxLongFormPosts: null,
      enableBasicScheduling: true,
      enableMultipleQueues: true,
      enableBulkScheduling: true,
      enableRepostsAndQuotes: true,
      enableEngagementFeed: true,
      enableGiveaways: true,
      enableCommissions: false,
      enableLeaderboards: true,
      enableAdvancedAnalytics: true,
      enableMultiAccountSwitching: true,
      enableWolfFilteringAndVortex: true,
      enableNativeS3BlossomStorage: true,
      enableRelayBlast: true,
      enableVisualPerks: false,
      enableLifetimeAccess: false,
    },
    {
      id: "founder",
      name: "Founder",
      description: "Lifetime access for early believers",
      sortOrder: 100,
      planBillingModel: PlanBillingModel.lifetime,
      purchasable: true,
      visibleOnPricingPage: true,
      isComingSoon: false,
      isSpecialOffering: true,
      founderSeatCap: 21,
      features: {
        basicScheduling: true,
        multipleQueues: true,
        bulkScheduling: true,
        repostsAndQuotes: true,
        engagementFeed: true,
        giveaways: true,
        commissions: "Very Low",
        leaderboards: true,
        advancedAnalytics: true,
        multiAccountSwitching: true,
        wolfFilteringAndVortex: true,
        nativeS3BlossomStorage: true,
        relayBlast: true,
        visualPerks: true,
        lifetimeAccess: true,
      },
      maxPostsPerMonth: null,
      maxQueueTypes: null,
      maxTemplates: null,
      maxLongFormPosts: null,
      enableBasicScheduling: true,
      enableMultipleQueues: true,
      enableBulkScheduling: true,
      enableRepostsAndQuotes: true,
      enableEngagementFeed: true,
      enableGiveaways: true,
      enableCommissions: false,
      enableLeaderboards: true,
      enableAdvancedAnalytics: true,
      enableMultiAccountSwitching: true,
      enableWolfFilteringAndVortex: true,
      enableNativeS3BlossomStorage: true,
      enableRelayBlast: true,
      enableVisualPerks: true,
      enableLifetimeAccess: true,
    },
  ];

  console.log("📋 Seeding plans...");

  for (const plan of plans) {
    await prisma.plan.upsert({
      where: { id: plan.id },
      create: { ...plan, isActive: true },
      update: {},
    });
  }

  for (const [planId, amounts] of Object.entries(hostedPrices)) {
    for (const [duration, priceSats] of Object.entries(amounts)) {
      const accessDurationMonths = Number(duration);
      const billingCadence = accessDurationMonths === 12 ? "yearly" : "monthly";
      const methods = ["lightning_one_time"] as Array<
        "lightning_one_time" | "nwc_auto_renew" | "btc_btcpay_onchain"
      >;
      if (accessDurationMonths === 12) methods.push("btc_btcpay_onchain");
      if (planId !== "founder" && [1, 12].includes(accessDurationMonths)) {
        methods.push("nwc_auto_renew");
      }
      for (const paymentMethod of methods) {
        const sku = {
          planId,
          accessDurationMonths,
          billingCadence,
          paymentMethod,
        } as const;
        await prisma.planPrice.upsert({
          where: {
            planId_billingCadence_accessDurationMonths_paymentMethod: sku,
          },
          create: { ...sku, priceSats },
          update: {},
        });
      }
    }
  }

  console.log("Plans and fixed sat prices seeded successfully.");
}

main()
  .then(async () => {
    await disconnectSeedClient();
  })
  .catch(async (e) => {
    console.error("❌ Seed failed:");
    console.error(e);
    await disconnectSeedClient();
    process.exit(1);
  });
