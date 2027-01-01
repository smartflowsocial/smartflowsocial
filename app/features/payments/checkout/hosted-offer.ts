export interface HostedOffer {
  planId: string;
  billingCadence: "monthly" | "yearly";
  accessDurationMonths: number;
  paymentMethod: "lightning_one_time" | "nwc_auto_renew" | "btc_btcpay_onchain";
}

export function isSupportedHostedOffer(offer: HostedOffer): boolean {
  const { planId, billingCadence, accessDurationMonths, paymentMethod } = offer;
  const yearly = billingCadence === "yearly" && accessDurationMonths === 12;
  const monthly = billingCadence === "monthly" && accessDurationMonths === 1;
  if (planId === "founder") {
    return (
      yearly &&
      ["lightning_one_time", "btc_btcpay_onchain"].includes(paymentMethod)
    );
  }
  if (!["starter", "creator", "pro"].includes(planId)) return false;
  switch (paymentMethod) {
    case "btc_btcpay_onchain":
      return yearly;
    case "nwc_auto_renew":
      return monthly || yearly;
    case "lightning_one_time":
      return (
        monthly ||
        yearly ||
        (billingCadence === "monthly" && [3, 6].includes(accessDurationMonths))
      );
  }
}

export function formatSats(amount: number): string {
  return `${amount.toLocaleString("en-US")} sats`;
}

export const FIXED_AUTO_RENEW_MODE = "fixed_auto_renew";
