import { FIXED_AUTO_RENEW_MODE } from "~/features/payments/checkout/hosted-offer";
/**
 * A saved wallet string is not permission to charge. Only an explicit
 * auto-renew subscription, with the wallet still connected, is billed again.
 */
export function isAutoRenewChargeEligible(input: {
  nwcEnabled: boolean;
  encryptedNwc: string | null;
  paymentMethod?: string | null;
  renewalMode?: string | null;
}): boolean {
  return (
    input.paymentMethod === "nwc_auto_renew" &&
    input.renewalMode === FIXED_AUTO_RENEW_MODE &&
    input.nwcEnabled === true &&
    typeof input.encryptedNwc === "string" &&
    input.encryptedNwc.length > 0
  );
}
