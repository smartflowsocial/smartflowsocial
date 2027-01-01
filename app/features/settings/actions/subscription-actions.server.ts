/**
 * Subscription action handlers
 */

import { data } from "react-router";

import {
  getPlanById,
  getPlanPriceSats,
  getUserSubscription,
  updateUserSubscription,
} from "~/features/payments/data";
import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import { LINKED_CHILD_BILLING_ERROR } from "~/features/payments/linked-account-subscription";
import { getUserBasicInfo } from "~/features/user";
import {
  cancelAtPeriodEndSchema,
  scheduleDowngradeSchema,
  switchToFreePlanSchema,
  validateFormDataOrRespond,
} from "~/lib/validation";

import {
  updateFixedRenewalConsent,
  updateSubscriptionCancelAtPeriodEnd,
  updateSubscriptionCancelAtPeriodEndAndMetadata,
} from "../repositories/subscription-actions-data.server";

async function rejectLinkedChildBilling(userId: string) {
  const me = await getUserBasicInfo(userId);
  if (!me?.isChild) return null;
  return data({ error: LINKED_CHILD_BILLING_ERROR }, { status: 400 });
}

const ERROR_NO_ACTIVE_SUBSCRIPTION = "No active subscription found";
const ERROR_SUBSCRIPTION_PLAN_NOT_FOUND = "Subscription plan not found";
const ERROR_PLAN_NOT_FOUND = "Plan not found";

async function handleCancelAtPeriodEnd(userId: string, formData: FormData) {
  const linkedChild = await rejectLinkedChildBilling(userId);
  if (linkedChild) return linkedChild;

  const result = validateFormDataOrRespond(formData, cancelAtPeriodEndSchema);
  if (!result.success) {
    return result.response;
  }

  const subscription = await getUserSubscription(userId);
  if (!subscription) {
    return data({ error: ERROR_NO_ACTIVE_SUBSCRIPTION }, { status: 400 });
  }
  if (!subscription.Plan) {
    return data({ error: ERROR_SUBSCRIPTION_PLAN_NOT_FOUND }, { status: 400 });
  }
  if (subscription.planId === "free") {
    return data(
      { error: "Free plan cannot be canceled at period end" },
      { status: 400 }
    );
  }
  if (subscription.Plan.enableLifetimeAccess) {
    return data(
      { error: "Lifetime plans cannot be canceled at period end" },
      { status: 400 }
    );
  }
  if (subscription.cancelAtPeriodEnd) {
    return data(
      { error: "Subscription is already set to cancel at period end" },
      { status: 400 }
    );
  }

  await updateSubscriptionCancelAtPeriodEnd(userId, true);

  return {
    success: true,
    message:
      "Your subscription will cancel at the end of the current billing period. You will keep access until then.",
  };
}

async function handleScheduleDowngrade(userId: string, formData: FormData) {
  const linkedChild = await rejectLinkedChildBilling(userId);
  if (linkedChild) return linkedChild;

  const result = validateFormDataOrRespond(formData, scheduleDowngradeSchema);
  if (!result.success) {
    return result.response;
  }

  const plan = await getPlanById(result.data.planId);
  if (!plan) {
    return data({ error: ERROR_PLAN_NOT_FOUND }, { status: 400 });
  }

  const subscription = await getUserSubscription(userId);
  if (!subscription) {
    return data({ error: ERROR_NO_ACTIVE_SUBSCRIPTION }, { status: 400 });
  }
  if (!subscription.Plan) {
    return data({ error: ERROR_SUBSCRIPTION_PLAN_NOT_FOUND }, { status: 400 });
  }
  if (subscription.planId === "free") {
    return data({ error: "You are already on the free plan" }, { status: 400 });
  }
  if (subscription.Plan.enableLifetimeAccess) {
    return data(
      { error: "Lifetime plans cannot be downgraded" },
      { status: 400 }
    );
  }
  if (subscription.planId === result.data.planId) {
    return data({ error: "You are already on this plan" }, { status: 400 });
  }

  const metadata = (subscription.metadata ?? {}) as Record<string, unknown>;
  if (subscription.cancelAtPeriodEnd && metadata["scheduledPlanId"]) {
    return data({ error: "A downgrade is already scheduled" }, { status: 400 });
  }

  await updateSubscriptionCancelAtPeriodEndAndMetadata(userId, {
    cancelAtPeriodEnd: true,
    metadata: { ...metadata, scheduledPlanId: result.data.planId },
  });

  return {
    success: true,
    message: `You will be moved to ${plan.name} at the end of your current billing period. You will keep access until ${subscription.currentPeriodEnd?.toLocaleDateString() ?? "period end"}.`,
  };
}

async function handleSwitchToFreePlan(userId: string, formData: FormData) {
  const linkedChild = await rejectLinkedChildBilling(userId);
  if (linkedChild) return linkedChild;

  const result = validateFormDataOrRespond(formData, switchToFreePlanSchema);
  if (!result.success) {
    return result.response;
  }

  const plan = await getPlanById(result.data.planId);
  if (!plan) {
    return data({ error: ERROR_PLAN_NOT_FOUND }, { status: 400 });
  }
  if (plan.id !== "free") {
    return data(
      { error: "This action is only allowed for free plans" },
      { status: 400 }
    );
  }

  const current = await getUserSubscription(userId);
  if (
    current?.Plan?.enableLifetimeAccess ||
    (current?.planId !== "free" &&
      current?.currentPeriodEnd &&
      current.currentPeriodEnd > new Date())
  ) {
    return data(
      { error: "Use the period-end controls to change your active plan." },
      { status: 409 }
    );
  }

  await updateUserSubscription(
    userId,
    result.data.planId,
    `free_${Date.now()}_${userId}`
  );

  return {
    success: true,
    message: "Successfully switched to free plan",
  };
}

async function acceptFixedRenewal(userId: string, formData: FormData) {
  const linkedChild = await rejectLinkedChildBilling(userId);
  if (linkedChild) return linkedChild;
  const subscription = await getUserSubscription(userId);
  const expectedAmountSats = Number(formData.get("expectedAmountSats"));
  const billingCadence = formData.get("billingCadence");
  if (
    formData.get("acceptRenewal") !== "yes" ||
    !Number.isSafeInteger(expectedAmountSats) ||
    expectedAmountSats <= 0 ||
    (billingCadence !== "monthly" && billingCadence !== "yearly") ||
    !subscription?.planId ||
    !subscription.currentPeriodEnd ||
    subscription.cancelAtPeriodEnd ||
    subscription.status !== "ACTIVE" ||
    subscription.currentPeriodEnd <= new Date() ||
    subscription.billingCadence !== billingCadence ||
    subscription.planId !== formData.get("planId")
  ) {
    return data(
      { error: "Review the current renewal terms for your active plan." },
      { status: 409 }
    );
  }
  const offer = {
    planId: subscription.planId,
    billingCadence,
    accessDurationMonths: billingCadence === "yearly" ? 12 : 1,
    paymentMethod: "nwc_auto_renew",
  } as const;
  const amount = await getPlanPriceSats(offer);
  if (amount !== expectedAmountSats) {
    return data(
      {
        error: "The price changed. Review the current amount before accepting.",
      },
      { status: 409 }
    );
  }
  const count = await updateFixedRenewalConsent({
    userId,
    planId: offer.planId,
    subscriptionId: subscription.id,
    billingCadence,
    periodStart: subscription.currentPeriodStart ?? subscription.startDate,
    periodEnd: subscription.currentPeriodEnd,
    amount,
  });
  return count === 1
    ? {
        success: true,
        message: "Fixed sat auto-renewal is authorized. No payment was made.",
      }
    : data(
        {
          error:
            "Connect a wallet and resolve any earlier wallet payments before enabling renewal.",
        },
        { status: 409 }
      );
}

export async function handleSubscriptionAction(
  userId: string,
  action: string,
  formData: FormData
) {
  if (currentDeployment().mode === "self-hosted") return null;
  if (action === "cancel_at_period_end") {
    return handleCancelAtPeriodEnd(userId, formData);
  }
  if (action === "schedule_downgrade") {
    return handleScheduleDowngrade(userId, formData);
  }
  if (action === "switch_to_free_plan") {
    return handleSwitchToFreePlan(userId, formData);
  }
  if (action === "accept_fixed_renewal")
    return acceptFixedRenewal(userId, formData);
  if (action === "top_up_subscription") {
    const linkedChild = await rejectLinkedChildBilling(userId);
    if (linkedChild) return linkedChild;
    return data(
      { error: "Open the current plans page to review your fixed sat top-up." },
      { status: 409 }
    );
  }
  return null;
}
