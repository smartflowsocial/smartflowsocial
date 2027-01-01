import {
  Crown,
  Calendar,
  Wallet,
  ArrowUpRight,
  AlertCircle,
} from "lucide-react";
import { Form, Link, useFetcher } from "react-router";

import {
  FIXED_AUTO_RENEW_MODE,
  formatSats,
} from "~/features/payments/checkout/hosted-offer";
import {
  parsePlanSelection,
  planReviewPath,
} from "~/features/payments/checkout/plan-selection";
import { useDeployment } from "~/features/payments/types";
import { INLINE_ICON_SIZE_CLASS } from "~/lib/icon-constants";

import {
  billingContextPrimaryCta,
  billingModeLabel,
  formatBillingPaidUntil,
} from "./billing/billing-overview-helpers";
import {
  formatBillingPaymentMethod,
  formatCadence,
  formatRenewalMode,
  formatSubscriptionDate,
  formatSubscriptionDateTime,
  getDisplaySubscriptionStatus,
  getStatusColor,
} from "./subscription/subscription-settings-helpers";
import type {
  Subscription,
  SubscriptionSettingsProps,
} from "./subscription/subscription-settings-types";

export type {
  PaymentHistory,
  Plan,
  Subscription,
  SubscriptionSettingsProps,
} from "./subscription/subscription-settings-types";

function isPaidExtendEligible(
  subscription: Subscription,
  billingContext: SubscriptionSettingsProps["billingContext"]
): boolean {
  if (!subscription.plan || subscription.plan.enableLifetimeAccess) {
    return false;
  }
  if (billingContext) {
    return billingContext.isPaidLifecycle;
  }
  return subscription.plan.id !== "free";
}

function isFreeOrNonPaidLifecycle(
  subscription: Subscription,
  billingContext: SubscriptionSettingsProps["billingContext"]
): boolean {
  if (!subscription.plan || subscription.plan.enableLifetimeAccess) {
    return false;
  }
  if (billingContext) {
    return !billingContext.isPaidLifecycle;
  }
  return subscription.plan.id === "free";
}

function NoSubscriptionMessage() {
  const deployment = useDeployment();
  if (deployment.mode === "self-hosted") {
    return (
      <div className="py-8 text-center">
        <h3 className="mb-2 text-lg font-medium">Self-hosted install</h3>
        <p className="text-text-secondary mx-auto mb-6 max-w-md text-sm">
          Scheduling, drafts, templates, bulk, and broadcast software are
          included. Hosted Blossom storage and hosted Blastr are separate
          services and are not unlocked by running this code.
        </p>
      </div>
    );
  }
  return (
    <div className="py-8 text-center">
      <Crown className="text-text mx-auto mb-4 h-12 w-12" />
      <h3 className="mb-2 text-lg font-medium">You’re on the Free plan</h3>
      <p className="text-text-secondary mx-auto mb-6 max-w-md text-sm">
        Upgrade to unlock premium scheduling, templates, engagement tools, and
        more.
      </p>
      <Link
        to="/plans"
        className="bg-action-primary text-action-primary-foreground hover:bg-action-primary/90 inline-cluster rounded-lg px-4 py-2 text-sm font-medium"
      >
        View plans
        <ArrowUpRight className={INLINE_ICON_SIZE_CLASS} />
      </Link>
    </div>
  );
}

function UpgradePlanSection() {
  return (
    <div className="border-border space-y-4 rounded-lg border p-4">
      <div>
        <p className="font-medium">Upgrade plan</p>
        <p className="text-text-secondary mt-1 text-sm">
          Paid plans raise the scheduled-item cap and add broadcast sending and
          premium infrastructure.
        </p>
      </div>
      <ul className="text-text-secondary list-inside list-disc space-y-1 text-sm">
        <li>More posts scheduled at the same time</li>
        <li>Broadcast sending</li>
        <li>Hosted media and higher limits</li>
      </ul>
      <div className="stack-tight sm:flex-row sm:flex-wrap sm:items-center">
        <Link
          to="/plans"
          className="bg-action-primary text-action-primary-foreground hover:bg-action-primary/90 inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium"
        >
          Choose a paid plan
          <ArrowUpRight className={INLINE_ICON_SIZE_CLASS} />
        </Link>
        <Link
          to="/plans"
          className="text-link hover:text-link-hover inline-cluster text-sm font-medium"
        >
          View all plans and features
          <ArrowUpRight className={INLINE_ICON_SIZE_CLASS} />
        </Link>
      </div>
    </div>
  );
}

/* eslint-disable sonarjs/cognitive-complexity -- Plan-state matrix and extend flow */
export function SubscriptionSettings({
  subscription,
  availablePlans,
  nwcEnabled,
  billingContext,
}: SubscriptionSettingsProps) {
  const deployment = useDeployment();
  const renewalFetcher = useFetcher<{
    success?: boolean;
    message?: string;
    error?: string;
  }>();
  const selection = parsePlanSelection(
    new URLSearchParams({
      plan: subscription?.planId ?? "",
      cadence: subscription?.billingCadence === "yearly" ? "yearly" : "monthly",
    })
  );
  const reviewPath = selection ? planReviewPath(selection) : "/plans";
  const renewalContext =
    subscription &&
    billingContext &&
    !subscription.plan?.enableLifetimeAccess &&
    billingContext.isPaidLifecycle
      ? billingContext
      : null;

  const showExtendBlock =
    subscription && isPaidExtendEligible(subscription, billingContext);

  const showUpgradeBlock =
    deployment.mode !== "self-hosted" &&
    subscription &&
    isFreeOrNonPaidLifecycle(subscription, billingContext);

  const primaryCta = billingContext
    ? billingContextPrimaryCta(billingContext.primaryCta)
    : { label: "View plans", to: "/plans" as const };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">
          Billing overview
        </h2>
        <p className="text-text-secondary mt-1 text-sm leading-relaxed">
          Your plan, renewal status, and next steps.
        </p>
      </div>
      {subscription ? (
        <div className="space-y-6">
          {/* Current plan summary */}
          <div className="bg-surface-hover/30 rounded-lg border p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                {/* Decorative premium-tier gold; intentionally raw, not a status color. */}
                <Crown className="h-5 w-5 text-yellow-500" />
                <div className="min-w-0">
                  <h3 className="font-medium">Current plan</h3>
                  <p className="text-2xl font-bold">
                    {subscription.plan?.name ?? "Unknown plan"}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-1 text-xs font-medium ${getStatusColor(
                        getDisplaySubscriptionStatus(subscription)
                      )}`}
                    >
                      {getDisplaySubscriptionStatus(subscription)}
                    </span>
                    {subscription.plan?.enableLifetimeAccess ? (
                      <span className="bg-surface-hover text-text inline-flex items-center rounded-full px-2 py-1 text-xs font-medium">
                        Lifetime access
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
              <div className="text-left sm:text-right">
                {subscription.plan?.enableLifetimeAccess
                  ? "Lifetime access"
                  : subscription.planId === "free"
                    ? "Free"
                    : subscription.renewalMode === FIXED_AUTO_RENEW_MODE &&
                        subscription.renewalPriceSats != null &&
                        !subscription.cancelAtPeriodEnd &&
                        subscription.renewalPriceSats ===
                          subscription.currentRenewalOfferSats &&
                        nwcEnabled
                      ? `${formatSats(subscription.renewalPriceSats)}/${subscription.billingCadence === "yearly" ? "year" : "month"}`
                      : "Manual renewal"}
              </div>
            </div>
          </div>

          {/* Merged renewal / billing context (paid recurring) */}
          {renewalContext ? (
            <div className="rounded-lg border p-4">
              <h3 className="mb-3 text-sm font-medium">Renewal and payment</h3>
              <dl className="text-text-secondary space-y-2 text-sm">
                <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between">
                  <dt>Renewal method</dt>
                  <dd className="text-text font-medium sm:text-right">
                    {billingModeLabel(renewalContext.commMode)}
                  </dd>
                </div>
                {formatBillingPaidUntil(renewalContext.paidUntil) ? (
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between">
                    <dt>Paid-through / next renewal</dt>
                    <dd className="text-text font-medium sm:text-right">
                      {formatBillingPaidUntil(renewalContext.paidUntil)}
                    </dd>
                  </div>
                ) : null}
                <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between">
                  <dt>Billing status</dt>
                  <dd className="text-text font-medium sm:text-right">
                    {renewalContext.uiStatus.replace(/_/g, " ")}
                  </dd>
                </div>
              </dl>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link
                  to={primaryCta.to}
                  prefetch="intent"
                  className="bg-action-primary text-action-primary-foreground hover:bg-action-primary/90 inline-flex rounded-md px-3 py-1.5 text-xs font-medium"
                >
                  {primaryCta.label}
                </Link>
                <Link
                  to="/dashboard/settings?billing=payments"
                  prefetch="intent"
                  className="border-border hover:bg-surface-hover inline-flex rounded-md border px-3 py-1.5 text-xs font-medium"
                >
                  Payment method and history
                </Link>
              </div>
            </div>
          ) : null}

          {/* Subscription details  -  paid price */}
          {subscription.plan && subscription.plan.id !== "free" ? (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="cluster-loose rounded-lg border p-4">
                <Calendar className="text-success h-5 w-5" />
                <div>
                  <p className="font-medium">Subscription started</p>
                  <p className="text-text-secondary text-sm">
                    {formatSubscriptionDate(subscription.startDate)}
                  </p>
                </div>
              </div>

              {(subscription.currentPeriodEnd ?? subscription.nextPaymentDue) &&
              !subscription.plan.enableLifetimeAccess ? (
                <div className="cluster-loose rounded-lg border p-4">
                  <Wallet className="text-link h-5 w-5" />
                  <div>
                    <p className="font-medium">Next renewal</p>
                    <p className="text-text-secondary text-sm">
                      {formatSubscriptionDate(
                        subscription.currentPeriodEnd ??
                          subscription.nextPaymentDue
                      )}
                    </p>
                  </div>
                </div>
              ) : null}

              {!subscription.plan.enableLifetimeAccess ? (
                <div className="cluster-loose rounded-lg border p-4 md:col-span-2">
                  <Wallet className="text-text-secondary h-5 w-5" />
                  <div>
                    <p className="font-medium">Billing</p>
                    <p className="text-text-secondary text-sm">
                      {formatCadence(subscription.billingCadence)} ·{" "}
                      {formatRenewalMode(subscription.renewalMode)}
                      {typeof subscription.accessDurationMonths === "number" &&
                      subscription.billingPaymentMethod ===
                        "lightning_one_time" ? (
                        <> · {subscription.accessDurationMonths}m upfront</>
                      ) : null}
                    </p>
                    <p className="text-text-secondary text-xs">
                      {formatBillingPaymentMethod(
                        subscription.billingPaymentMethod
                      )}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {subscription.status === "PAST_DUE" ||
          subscription.status === "UNPAID" ? (
            <div className="dark:border-border dark:bg-surface-hover border-warning/40 bg-warning/12 rounded-lg border p-4">
              <div className="cluster">
                <AlertCircle className="dark:text-text text-warning h-5 w-5" />
                <div className="space-y-1">
                  <p className="dark:text-text text-warning-text text-sm font-medium">
                    Renewal issue detected
                  </p>
                  {subscription.nextRenewalAttemptAt ? (
                    <p className="text-text-secondary text-xs">
                      Next retry:{" "}
                      {formatSubscriptionDateTime(
                        subscription.nextRenewalAttemptAt
                      )}
                    </p>
                  ) : null}
                  {subscription.gracePeriodEndsAt ? (
                    <p className="text-text-secondary text-xs">
                      Grace until:{" "}
                      {formatSubscriptionDateTime(
                        subscription.gracePeriodEndsAt
                      )}
                    </p>
                  ) : null}
                  {typeof subscription.renewalFailureCount === "number" ? (
                    <p className="text-text-secondary text-xs">
                      Failed attempts: {subscription.renewalFailureCount}
                    </p>
                  ) : null}
                </div>
              </div>
              <Link
                to="/plans"
                className="text-link hover:text-link-hover mt-2 inline-block text-sm font-medium hover:underline"
              >
                Resolve renewal
              </Link>
            </div>
          ) : null}

          {subscription.cancelAtPeriodEnd ? (
            <div className="dark:border-border dark:bg-surface-hover border-warning/40 bg-warning/12 rounded-lg border p-4">
              <div className="cluster">
                <AlertCircle className="dark:text-text text-warning-text h-5 w-5" />
                <p className="dark:text-text text-warning-text text-sm font-medium">
                  Your subscription is set to cancel at the end of the current
                  period
                </p>
              </div>
            </div>
          ) : null}

          {subscription.plan &&
          subscription.plan.id !== "free" &&
          !subscription.plan.enableLifetimeAccess &&
          getDisplaySubscriptionStatus(subscription) === "EXPIRED" ? (
            <div className="dark:border-border dark:bg-surface-hover border-warning/40 bg-warning/12 rounded-lg border p-4">
              <div className="cluster">
                <AlertCircle className="dark:text-text text-warning h-5 w-5" />
                <p className="dark:text-text text-warning-text text-sm font-medium">
                  Your access to {subscription.plan.name} expired on{" "}
                  {formatSubscriptionDate(
                    subscription.currentPeriodEnd ?? subscription.nextPaymentDue
                  )}
                  . Choose a plan to restore access.
                </p>
              </div>
              <Link
                to="/plans"
                className="text-link hover:text-link-hover mt-2 inline-block text-sm font-medium hover:underline"
              >
                View plans
              </Link>
            </div>
          ) : null}

          {subscription.plan &&
          subscription.plan.id !== "free" &&
          !subscription.plan.enableLifetimeAccess &&
          !subscription.cancelAtPeriodEnd &&
          getDisplaySubscriptionStatus(subscription) === "ACTIVE" ? (
            <div className="border-border space-y-4 rounded-lg border p-4">
              <div>
                <p className="text-text-secondary mb-2 text-sm">
                  You keep access to {subscription.plan.name} until{" "}
                  {formatSubscriptionDate(
                    subscription.currentPeriodEnd ?? subscription.nextPaymentDue
                  )}
                  .
                </p>
                <Form method="post">
                  <input
                    type="hidden"
                    name="_action"
                    value="cancel_at_period_end"
                  />
                  <button
                    type="submit"
                    className="text-danger hover:text-danger/90 text-sm font-medium"
                  >
                    Cancel at period end
                  </button>
                </Form>
              </div>
              {availablePlans.some(
                (p) =>
                  p.id !== subscription.planId && p.id !== subscription.plan?.id
              ) ? (
                <div className="border-border border-t pt-4">
                  <p className="text-text-secondary mb-2 text-sm">
                    Switch to another plan at period end:
                  </p>
                  <Form
                    method="post"
                    className="flex flex-wrap items-center gap-2"
                  >
                    <input
                      type="hidden"
                      name="_action"
                      value="schedule_downgrade"
                    />
                    <select
                      name="planId"
                      className="border-border bg-canvas text-text rounded-md border px-3 py-1.5 text-sm"
                      required
                    >
                      <option value="">Choose plan</option>
                      {availablePlans
                        .filter(
                          (p) =>
                            p.id !== subscription.planId &&
                            p.id !== subscription.plan?.id
                        )
                        .map((plan) => (
                          <option key={plan.id} value={plan.id}>
                            {plan.name}
                            {plan.id === "free" ? " (Free)" : ""}
                          </option>
                        ))}
                    </select>
                    <button
                      type="submit"
                      className="border-border bg-surface-hover text-text-secondary hover:bg-surface-hover/80 rounded-md border px-3 py-1.5 text-sm font-medium"
                    >
                      Switch at period end
                    </button>
                  </Form>
                </div>
              ) : null}
            </div>
          ) : null}

          {subscription.currentRenewalOfferSats != null &&
          nwcEnabled &&
          subscription.status === "ACTIVE" &&
          !subscription.cancelAtPeriodEnd &&
          (subscription.renewalMode !== FIXED_AUTO_RENEW_MODE ||
            subscription.renewalPriceSats !==
              subscription.currentRenewalOfferSats) ? (
            <renewalFetcher.Form
              method="post"
              className="border-border space-y-3 rounded-lg border p-4"
            >
              <h3 className="font-medium">Authorize fixed sat renewal</h3>
              <input
                type="hidden"
                name="_action"
                value="accept_fixed_renewal"
              />
              <input
                type="hidden"
                name="planId"
                value={subscription.planId ?? ""}
              />
              <input
                type="hidden"
                name="billingCadence"
                value={subscription.billingCadence}
              />
              <input
                type="hidden"
                name="expectedAmountSats"
                value={subscription.currentRenewalOfferSats}
              />
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  name="acceptRenewal"
                  value="yes"
                  required
                />
                <span>
                  I authorize {formatSats(subscription.currentRenewalOfferSats)}{" "}
                  per
                  {subscription.billingCadence === "yearly"
                    ? " year"
                    : " month"}{" "}
                  through my connected wallet. The first charge is due{" "}
                  {formatSubscriptionDate(subscription.currentPeriodEnd)}.
                </span>
              </label>
              <button
                type="submit"
                disabled={renewalFetcher.state !== "idle"}
                className="bg-action-primary text-action-primary-foreground rounded-md px-4 py-2 text-sm font-medium"
              >
                Enable auto-renewal
              </button>
              <p role="status" className="text-sm">
                {renewalFetcher.data?.error ?? renewalFetcher.data?.message}
              </p>
            </renewalFetcher.Form>
          ) : null}

          {/* Plan management: extend (paid lifecycle only) */}
          {showExtendBlock && !subscription.plan?.enableLifetimeAccess ? (
            <div className="border-border space-y-4 rounded-lg border p-4">
              <div>
                <p className="font-medium">Extend subscription</p>
                <p className="text-text-secondary text-sm">
                  Add paid time. Your paid-through date moves forward without
                  losing remaining days.
                </p>
              </div>

              <Link
                to={reviewPath}
                className="text-link hover:text-link-hover inline-cluster text-sm font-medium"
              >
                Review fixed sat prices
                <ArrowUpRight className={INLINE_ICON_SIZE_CLASS} />
              </Link>
              <Link
                to="/plans"
                className="text-link hover:text-link-hover ml-4 text-sm"
              >
                Compare plans
              </Link>
            </div>
          ) : null}

          {showUpgradeBlock ? <UpgradePlanSection /> : null}

          {subscription.plan?.enableLifetimeAccess ? (
            <div className="text-center">
              <Link
                to="/plans"
                className="text-link hover:text-link-hover inline-cluster text-sm font-medium"
              >
                View plans and features
                <ArrowUpRight className={INLINE_ICON_SIZE_CLASS} />
              </Link>
            </div>
          ) : null}
        </div>
      ) : (
        <NoSubscriptionMessage />
      )}
    </div>
  );
}
/* eslint-enable sonarjs/cognitive-complexity */
