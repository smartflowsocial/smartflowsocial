import type { PlanCheckoutPricing } from "~/features/payments/checkout/checkout-pricing";

/**
 * Normalized plan row for pricing UI + checkout (from plans loader).
 */
export interface LoaderPlanCheckoutPricing extends PlanCheckoutPricing {}

export interface PricingPagePlan {
  id: string;
  name: string;
  monthlyPriceSats: number | null;
  yearlyPriceSats: number | null;
  /** Shown under yearly price for Creator/Pro when yearly < 12× monthly. */
  yearlySavingsNote: string | null;
  checkoutPricing: LoaderPlanCheckoutPricing;
  description: string;
  features: Record<string, boolean | string>;
  planBillingModel: "free" | "recurring" | "lifetime" | "disabled";
  purchasable: boolean;
  isComingSoon: boolean;
  /** When true, card uses subdued “coming soon” styling and no checkout. */
  isTeamsPlaceholder: boolean;
  /** Bullet list for pricing cards */
  callouts: string[];
}

export interface FounderOfferingPayload {
  id: string;
  name: string;
  description: string;
  oneTimePriceSats: number | null;
  seatCap: number;
  seatsClaimed: number;
  seatsRemaining: number;
  /** User can start checkout (seats left and plan purchasable). */
  canPurchase: boolean;
  benefits: string[];
  features: Record<string, boolean | string>;
  checkoutPricing: LoaderPlanCheckoutPricing;
}

export function yearlySavingsLabel(
  monthlySats: number | null,
  yearlySats: number | null
): string | null {
  return monthlySats != null && yearlySats === monthlySats * 10
    ? "12 months for the price of 10"
    : null;
}
