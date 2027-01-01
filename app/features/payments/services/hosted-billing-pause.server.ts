/** Pauses new provider requests while existing payments can still reconcile. */
export function hostedBillingPaused(): boolean {
  return process.env["HOSTED_BILLING_PAUSED"] === "true";
}
