import type { CheckoutPaymentMethodId } from "./checkout-method-config";

export interface PlanCheckoutPricing {
  nwcAutoRenewMonthlySats: number | null;
  nwcAutoRenewYearlySats: number | null;
  lightningOneTimeMonthlySats: Record<number, number | null>;
  lightningOneTimeYearlySats: number | null;
  btcOnchainYearlySats: number | null;
}

export function computeCheckoutDueSats(params: {
  method: CheckoutPaymentMethodId;
  billingCadence: "monthly" | "yearly";
  accessDurationMonths: number;
  pricing: PlanCheckoutPricing;
}): number | null {
  const { method, billingCadence, accessDurationMonths, pricing } = params;

  switch (method) {
    case "auto_renew":
      return billingCadence === "yearly"
        ? pricing.nwcAutoRenewYearlySats
        : pricing.nwcAutoRenewMonthlySats;
    case "lightning_one_time":
      if (billingCadence === "yearly") {
        return pricing.lightningOneTimeYearlySats;
      }
      {
        const v = pricing.lightningOneTimeMonthlySats[accessDurationMonths];
        return typeof v === "number" ? v : null;
      }
    case "btc_onchain":
      return pricing.btcOnchainYearlySats;
    default:
      return null;
  }
}

export function renewalSummaryLine(params: {
  method: CheckoutPaymentMethodId;
  billingCadence: "monthly" | "yearly";
  accessDurationMonths: number;
}): string {
  switch (params.method) {
    case "auto_renew":
      return params.billingCadence === "yearly"
        ? "Renews yearly until you cancel"
        : "Renews monthly until you cancel";
    case "lightning_one_time":
      return "No auto-renew  -  pay again to extend";
    case "btc_onchain":
      return "One year prepaid (no auto-renew)";
    default:
      return "";
  }
}
