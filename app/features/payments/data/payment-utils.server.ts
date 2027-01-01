/**
 * Payment utility functions
 * Helper functions for payment processing
 */

/**
 * Extract invoice string from request object
 */
export function extractInvoiceFromRequest(request: unknown): string {
  const requestRecord =
    request && typeof request === "object" && !Array.isArray(request)
      ? (request as Record<string, unknown>)
      : {};
  const invoiceValue = requestRecord["invoice"];

  if (typeof invoiceValue === "string") {
    return invoiceValue;
  }

  if (
    invoiceValue &&
    typeof invoiceValue === "object" &&
    !Array.isArray(invoiceValue) &&
    "paymentRequest" in invoiceValue &&
    typeof (invoiceValue as { paymentRequest?: unknown }).paymentRequest ===
      "string"
  ) {
    return (invoiceValue as { paymentRequest: string }).paymentRequest;
  }

  return "";
}

/**
 * Extract payment hash from request object
 */
export function extractPaymentHashFromRequest(request: unknown): string {
  const requestRecord =
    request && typeof request === "object" && !Array.isArray(request)
      ? (request as Record<string, unknown>)
      : {};
  const invoiceValue = requestRecord["invoice"];
  const paymentHashValue = requestRecord["paymentHash"];

  if (typeof paymentHashValue === "string") {
    return paymentHashValue;
  }

  const invoiceObj =
    invoiceValue &&
    typeof invoiceValue === "object" &&
    !Array.isArray(invoiceValue)
      ? (invoiceValue as Record<string, unknown>)
      : null;

  if (invoiceObj && "paymentHash" in invoiceObj) {
    return String(invoiceObj["paymentHash"]);
  }

  return "";
}
