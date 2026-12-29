import { describe, expect, it } from "vitest";

import { isLikelyNwcConnectionString } from "~/features/payments/checkout/nwc-string-guard";

describe("isLikelyNwcConnectionString", () => {
  it("accepts nostr+walletconnect URL", () => {
    expect(
      isLikelyNwcConnectionString(
        "nostr+walletconnect://relay.example/nwc?token=abc"
      )
    ).toBe(true);
  });

  it("rejects short strings", () => {
    expect(isLikelyNwcConnectionString("short")).toBe(false);
  });
});
