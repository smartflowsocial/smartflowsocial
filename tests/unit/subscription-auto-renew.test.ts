import { describe, expect, it } from "vitest";

import { isAutoRenewChargeEligible } from "~/features/payments/services/subscription-auto-renew.server";

describe("auto-renew charge eligibility", () => {
  const connected = {
    nwcEnabled: true,
    encryptedNwc: "encrypted",
    paymentMethod: "nwc_auto_renew",
    renewalMode: "fixed_auto_renew",
  };

  it("charges only an auto-renew subscription with a connected wallet", () => {
    expect(isAutoRenewChargeEligible(connected)).toBe(true);
  });

  it("does not charge a one-time purchase that still has a wallet saved", () => {
    expect(
      isAutoRenewChargeEligible({
        ...connected,
        paymentMethod: "lightning_one_time",
        renewalMode: "manual",
      })
    ).toBe(false);
  });

  it("does not charge auto-renew after the wallet is disconnected", () => {
    expect(
      isAutoRenewChargeEligible({
        ...connected,
        nwcEnabled: false,
        encryptedNwc: null,
      })
    ).toBe(false);
  });

  it("rejects the legacy recurring mode even while the wallet is connected", () => {
    expect(
      isAutoRenewChargeEligible({
        nwcEnabled: true,
        encryptedNwc: "connected",
        paymentMethod: "nwc_auto_renew",
        renewalMode: "auto_renew",
      })
    ).toBe(false);
  });
});
