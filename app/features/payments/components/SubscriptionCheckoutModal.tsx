/**
 * Subscription checkout: single-surface guided flow (method selector + detail panel + summary).
 */

import { Loader2 } from "lucide-react";
import { useRef, useState } from "react";

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { trackCheckoutEvent } from "~/features/payments/checkout/checkout-analytics.client";
import type { CheckoutPaymentMethodId } from "~/features/payments/checkout/checkout-method-config";
import {
  defaultCheckoutPaymentMethod,
  getAvailableCheckoutMethods,
} from "~/features/payments/checkout/checkout-method-config";
import { computeCheckoutDueSats } from "~/features/payments/checkout/checkout-pricing";
import type { PlanCheckoutPricing } from "~/features/payments/checkout/checkout-pricing";
import { formatSats } from "~/features/payments/checkout/hosted-offer";
import { isLikelyNwcConnectionString } from "~/features/payments/checkout/nwc-string-guard";
import { CheckoutSummary } from "~/features/payments/components/checkout/CheckoutSummary";
import { PaymentMethodSelector } from "~/features/payments/components/checkout/PaymentMethodSelector";

export interface SubscriptionCheckoutPlan {
  id: string;
  name: string;
  checkoutPricing: PlanCheckoutPricing;
}

interface SubscriptionCheckoutModalProps {
  isOpen: boolean;
  plan: SubscriptionCheckoutPlan | null;
  isSubmitting: boolean;
  billingCadence: "monthly" | "yearly";
  manualDurations: readonly number[];
  selectedManualDurationMonths: number;
  onSelectedManualDurationMonthsChange: (months: number) => void;
  nwcString: string;
  onNwcStringChange: (value: string) => void;
  onSelectManual: () => void;
  onSelectAutoRenew: () => void;
  btcpayYearlyOnChainEnabled?: boolean;
  onSelectBtcOnchain?: () => void;
  onClose: () => void;
  errorMessage?: string;
  paymentMethod: CheckoutPaymentMethodId;
  onPaymentMethodChange: (method: CheckoutPaymentMethodId) => void;
}

export { defaultCheckoutPaymentMethod };

export function SubscriptionCheckoutModal({
  isOpen,
  plan,
  isSubmitting,
  billingCadence,
  manualDurations,
  selectedManualDurationMonths,
  onSelectedManualDurationMonthsChange,
  nwcString,
  onNwcStringChange,
  onSelectManual,
  onSelectAutoRenew,
  btcpayYearlyOnChainEnabled,
  onSelectBtcOnchain,
  onClose,
  errorMessage,
  paymentMethod,
  onPaymentMethodChange,
}: SubscriptionCheckoutModalProps) {
  const [acceptedTerms, setAcceptedTerms] = useState("");
  const [nwcTouched, setNwcTouched] = useState(false);
  const nwcStartedRef = useRef(false);
  const nwcValidEmittedRef = useRef(false);

  if (!isOpen || !plan) return null;

  const showManualDurationPicker = billingCadence === "monthly";
  const accessMonths =
    billingCadence === "yearly" ? 12 : selectedManualDurationMonths;

  const available = getAvailableCheckoutMethods({
    planId: plan.id,
    billingCadence,
    btcpayYearlyOnChainEnabled:
      Boolean(btcpayYearlyOnChainEnabled) &&
      plan.checkoutPricing.btcOnchainYearlySats != null,
  }).filter(
    (method) =>
      method !== "auto_renew" || accessMonths === 1 || accessMonths === 12
  );

  const effectiveMethod = available.includes(paymentMethod)
    ? paymentMethod
    : (available[0] ?? defaultCheckoutPaymentMethod());

  const due = computeCheckoutDueSats({
    method: effectiveMethod,
    billingCadence,
    accessDurationMonths: accessMonths,
    pricing: plan.checkoutPricing,
  });
  const consentKey = `${plan.id}:${billingCadence}:${due ?? "unavailable"}`;
  const autoRenewOk = isLikelyNwcConnectionString(nwcString);
  const showNwcError =
    nwcTouched &&
    nwcString.trim().length > 0 &&
    !isLikelyNwcConnectionString(nwcString);

  const handleNwcChange = (v: string) => {
    if (!nwcStartedRef.current && v.trim().length > 0) {
      nwcStartedRef.current = true;
      trackCheckoutEvent("nwc_input_started", {
        source: "plans_page",
        plan: plan.id,
      });
    }
    const valid = isLikelyNwcConnectionString(v);
    if (valid && !nwcValidEmittedRef.current) {
      nwcValidEmittedRef.current = true;
      trackCheckoutEvent("nwc_input_valid", {
        source: "plans_page",
        plan: plan.id,
      });
    }
    if (!valid) {
      nwcValidEmittedRef.current = false;
    }
    onNwcStringChange(v);
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          setNwcTouched(false);
          nwcStartedRef.current = false;
          nwcValidEmittedRef.current = false;
          onClose();
        }
      }}
    >
      <DialogContent
        hideCloseButton
        className="bg-canvas max-h-[90dvh] max-w-[920px] gap-0 overflow-y-auto p-0 sm:max-w-[920px]"
      >
        <div className="p-6 pb-0">
          <div className="mb-4 flex items-start justify-between gap-4">
            <DialogHeader className="space-y-1.5 text-left">
              <DialogTitle className="text-xl font-semibold">
                Complete checkout
              </DialogTitle>
              <p className="text-text text-base font-semibold">
                {plan.name} ·{" "}
                {accessMonths === 1 ? "1 month" : `${accessMonths} months`}
              </p>
              <p className="text-text text-2xl font-bold tracking-tight tabular-nums">
                {due == null ? "Unavailable" : formatSats(due)}
                {due == null ? null : (
                  <span className="text-text-secondary ml-2 text-sm font-medium">
                    due now
                  </span>
                )}
              </p>
            </DialogHeader>
            <DialogClose asChild>
              <button
                type="button"
                className="focus-ring border-border bg-surface-hover text-text-secondary hover:bg-surface-hover/80 shrink-0 rounded-lg border px-3 py-2 text-sm font-medium"
              >
                Close
              </button>
            </DialogClose>
          </div>
        </div>

        <div className="space-y-4 px-6 py-4">
          <PaymentMethodSelector
            methods={available}
            value={effectiveMethod}
            disabled={isSubmitting}
            onChange={onPaymentMethodChange}
          />

          <div className="border-border space-y-4 border-t pt-4">
            {effectiveMethod === "auto_renew" ? (
              <section aria-labelledby="panel-auto-renew">
                <h4
                  id="panel-auto-renew"
                  className="text-text mb-1 text-base font-semibold"
                >
                  Auto-renew with wallet
                  <span className="bg-selection-wash text-selection-foreground ml-2 rounded-full px-2 py-0.5 text-xs font-medium">
                    Recommended
                  </span>
                </h4>
                <p className="text-text-secondary text-sm leading-relaxed">
                  Connect Nostr Wallet Connect once, pay the first invoice, then
                  renew on cadence until you cancel.
                </p>
                <p className="text-text-secondary mt-2 text-xs">
                  Best for uninterrupted access without manual renewals.
                </p>
                <div className="mt-4">
                  <label
                    htmlFor="checkout-nwc-string"
                    className="text-text-secondary mb-1 block text-xs font-medium"
                  >
                    NWC connection string
                  </label>
                  <textarea
                    id="checkout-nwc-string"
                    value={nwcString}
                    onChange={(e) => handleNwcChange(e.target.value)}
                    onBlur={() => setNwcTouched(true)}
                    placeholder="nostr+walletconnect://…"
                    autoComplete="off"
                    className="focus-ring border-border bg-surface-hover text-text focus:border-brand min-h-[84px] w-full rounded-lg border px-3 py-2 text-xs"
                  />
                  {showNwcError ? (
                    <p className="text-danger mt-1 text-xs" role="alert">
                      Enter a valid Nostr Wallet Connect URL
                      (nostr+walletconnect://…).
                    </p>
                  ) : (
                    <p className="text-text-secondary mt-1 text-xs">
                      Enter a connection to authorize the first payment and
                      scheduled renewals. Your wallet controls the spending
                      permissions and limits.
                    </p>
                  )}
                </div>
              </section>
            ) : null}

            {effectiveMethod === "lightning_one_time" ? (
              <section aria-labelledby="panel-ln">
                <h4
                  id="panel-ln"
                  className="text-text mb-1 text-base font-semibold"
                >
                  One-time Lightning payment
                </h4>
                <p className="text-text-secondary text-sm leading-relaxed">
                  Pay each invoice manually. Access runs for the term you pay
                  for; nothing renews unless you come back and pay again.
                </p>
                <p className="text-text-secondary mt-2 text-xs">
                  No NWC required - scan and pay.
                </p>
                {showManualDurationPicker ? (
                  <div className="mt-4">
                    <label
                      htmlFor="checkout-manual-duration"
                      className="text-text-secondary mb-1 block text-xs font-medium"
                    >
                      Access period
                    </label>
                    <select
                      id="checkout-manual-duration"
                      value={selectedManualDurationMonths}
                      onChange={(e) =>
                        onSelectedManualDurationMonthsChange(
                          Number(e.target.value)
                        )
                      }
                      disabled={isSubmitting}
                      className="focus-ring border-border bg-surface-hover text-text focus:border-brand w-full max-w-md rounded-lg border px-3 py-2 text-sm"
                    >
                      {manualDurations.map((months) => (
                        <option key={months} value={months}>
                          {months === 1
                            ? "1 month"
                            : months === 3
                              ? "3 months"
                              : months === 6
                                ? "6 months"
                                : `${months} months`}
                        </option>
                      ))}
                    </select>
                    <p className="text-text-secondary mt-2 text-xs">
                      Automatic renewal is available for monthly and yearly
                      terms.
                    </p>
                  </div>
                ) : (
                  <p className="text-text-secondary mt-4 text-sm">
                    Yearly Lightning is one invoice for 12 months upfront.
                  </p>
                )}
              </section>
            ) : null}

            {effectiveMethod === "btc_onchain" &&
            billingCadence === "yearly" &&
            typeof onSelectBtcOnchain === "function" ? (
              <section aria-labelledby="panel-btc">
                <h4
                  id="panel-btc"
                  className="text-text mb-1 text-base font-semibold"
                >
                  Bitcoin on-chain
                </h4>
                <p className="text-text-secondary text-sm leading-relaxed">
                  Pay from any BTC wallet through BTCPay. Access turns on after
                  the required confirmations land.
                </p>
                <p className="text-text-secondary mt-2 text-xs">
                  Suited to yearly or larger amounts. Yearly billing only.
                </p>
              </section>
            ) : null}
          </div>

          <CheckoutSummary
            planLabel={plan.name}
            billingCadence={billingCadence}
            method={effectiveMethod}
            accessDurationMonths={accessMonths}
            pricing={plan.checkoutPricing}
          />

          {effectiveMethod === "auto_renew" && due != null ? (
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={acceptedTerms === consentKey}
                onChange={(event) =>
                  setAcceptedTerms(event.target.checked ? consentKey : "")
                }
              />
              <span>
                I authorize {formatSats(due)} now and{" "}
                {billingCadence === "yearly" ? "each year" : "each month"} at
                the end of the paid period until I cancel.
              </span>
            </label>
          ) : null}
          {errorMessage ? (
            <p className="text-danger text-sm" role="alert">
              {errorMessage}
            </p>
          ) : null}

          <div className="stack-tight border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
            <DialogClose asChild>
              <button
                type="button"
                className="focus-ring border-border bg-canvas text-text-secondary hover:bg-surface-hover/60 order-2 rounded-lg border px-4 py-2.5 text-sm font-medium sm:order-1"
              >
                Change plan
              </button>
            </DialogClose>
            <div className="order-1 flex w-full flex-col gap-2 sm:order-2 sm:max-w-md sm:flex-1">
              {effectiveMethod === "auto_renew" ? (
                <button
                  type="button"
                  onClick={onSelectAutoRenew}
                  disabled={
                    isSubmitting ||
                    due == null ||
                    !autoRenewOk ||
                    acceptedTerms !== consentKey
                  }
                  className="focus-ring bg-action-primary text-action-primary-foreground hover:bg-action-primary/90 motion-fast w-full rounded-lg px-4 py-3 text-sm font-medium disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Starting…
                    </span>
                  ) : (
                    "Start auto-renewing plan"
                  )}
                </button>
              ) : null}
              {effectiveMethod === "lightning_one_time" ? (
                <button
                  type="button"
                  onClick={onSelectManual}
                  disabled={isSubmitting || due == null}
                  className="focus-ring bg-action-primary text-action-primary-foreground hover:bg-action-primary/90 motion-fast w-full rounded-lg px-4 py-3 text-sm font-medium disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Generating invoice…
                    </span>
                  ) : (
                    "Generate Lightning invoice"
                  )}
                </button>
              ) : null}
              {effectiveMethod === "btc_onchain" &&
              typeof onSelectBtcOnchain === "function" ? (
                <button
                  type="button"
                  onClick={onSelectBtcOnchain}
                  disabled={isSubmitting || due == null}
                  className="focus-ring bg-action-primary text-action-primary-foreground hover:bg-action-primary/90 motion-fast w-full rounded-lg px-4 py-3 text-sm font-medium disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Preparing…
                    </span>
                  ) : (
                    "Continue to BTCPay"
                  )}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
