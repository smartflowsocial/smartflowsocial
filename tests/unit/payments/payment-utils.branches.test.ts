import { describe, expect, it } from "vitest";

import {
  extractInvoiceFromRequest,
  extractPaymentHashFromRequest,
} from "~/features/payments/data/payment-utils.server";

describe("extractInvoiceFromRequest", () => {
  it("returns an empty string for missing and non-object requests", () => {
    expect(extractInvoiceFromRequest(null)).toBe("");
    expect(extractInvoiceFromRequest(undefined)).toBe("");
    expect(extractInvoiceFromRequest(4)).toBe("");
    expect(extractInvoiceFromRequest("lnbc1")).toBe("");
    expect(extractInvoiceFromRequest(["lnbc1"])).toBe("");
    expect(extractInvoiceFromRequest({})).toBe("");
  });

  it("returns a string invoice and a nested payment request", () => {
    expect(extractInvoiceFromRequest({ invoice: "lnbc1direct" })).toBe(
      "lnbc1direct"
    );
    expect(
      extractInvoiceFromRequest({
        invoice: { paymentRequest: "lnbc1nested" },
      })
    ).toBe("lnbc1nested");
  });

  it("returns an empty string for invoice shapes that are not payment requests", () => {
    expect(extractInvoiceFromRequest({ invoice: null })).toBe("");
    expect(extractInvoiceFromRequest({ invoice: ["lnbc1"] })).toBe("");
    expect(extractInvoiceFromRequest({ invoice: { other: "lnbc1" } })).toBe("");
    expect(extractInvoiceFromRequest({ invoice: { paymentRequest: 12 } })).toBe(
      ""
    );
  });
});

describe("extractPaymentHashFromRequest", () => {
  it("prefers a direct string payment hash", () => {
    expect(
      extractPaymentHashFromRequest({
        paymentHash: "direct",
        invoice: { paymentHash: "nested" },
      })
    ).toBe("direct");
    expect(extractPaymentHashFromRequest({ paymentHash: "" })).toBe("");
  });

  it("stringifies a hash stored on the invoice object", () => {
    expect(
      extractPaymentHashFromRequest({
        paymentHash: 12,
        invoice: { paymentHash: 99 },
      })
    ).toBe("99");
    expect(
      extractPaymentHashFromRequest({ invoice: { paymentHash: null } })
    ).toBe("null");
    expect(
      extractPaymentHashFromRequest({ invoice: { paymentHash: { id: 1 } } })
    ).toBe("[object Object]");
  });

  it("returns an empty string when no hash is present", () => {
    expect(extractPaymentHashFromRequest(null)).toBe("");
    expect(extractPaymentHashFromRequest(["hash"])).toBe("");
    expect(extractPaymentHashFromRequest({ invoice: ["hash"] })).toBe("");
    expect(extractPaymentHashFromRequest({ invoice: {} })).toBe("");
  });
});
