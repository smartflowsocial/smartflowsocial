/**
 * Accounts management action handlers
 */

import { data } from "react-router";

import {
  updateUserSubscription,
  getUserSubscription,
} from "~/features/payments/data";
import {
  currentDeployment,
  multiAccountAccess,
} from "~/features/payments/entitlements/deployment-mode.server";
import { parseCommercialPlanType } from "~/features/payments/plan-mapping";
import { getCanonicalPlanPolicy } from "~/features/payments/plan-policy";
import {
  getUserBasicInfo,
  searchUsersByProfileName,
  requestChildLink,
  cancelChildLinkRequest,
  unlinkParent,
  unlinkChildByParent,
  getUserIdByNpub,
} from "~/features/user";
import { handleDashboardAction } from "~/features/user/services/dashboard.server";
import { logWarning } from "~/lib/error-logger.server";
import {
  searchAccountsSchema,
  requestChildSchema,
  cancelChildRequestSchema,
  unlinkChildSchema,
  validateFormDataOrRespond,
} from "~/lib/validation";

// ============================================================================
// Action Handlers
// ============================================================================

async function handleSearchAccounts(
  formData: FormData,
  me: Awaited<ReturnType<typeof getUserBasicInfo>>
) {
  const result = validateFormDataOrRespond(formData, searchAccountsSchema);
  if (!result.success) {
    return result.response;
  }
  if (me?.isChild) {
    return data(
      { error: "Child accounts cannot search or manage child accounts." },
      { status: 403 }
    );
  }
  const results = await searchUsersByProfileName(
    result.data.q,
    me?.npub ?? undefined
  );
  return { results };
}

async function handleRequestChild(
  formData: FormData,
  me: Awaited<ReturnType<typeof getUserBasicInfo>>
) {
  const result = validateFormDataOrRespond(formData, requestChildSchema);
  if (!result.success) {
    return result.response;
  }
  if (me?.isChild) {
    return data(
      { error: "Child accounts cannot link child accounts." },
      { status: 403 }
    );
  }
  const parentNpub = me?.npub ?? "";
  const res = await requestChildLink(parentNpub, result.data.childNpub);
  if (!res.ok) {
    return data({ error: res.reason }, { status: 400 });
  }
  return { success: true };
}

async function handleCancelChildRequest(
  formData: FormData,
  me: Awaited<ReturnType<typeof getUserBasicInfo>>
) {
  const result = validateFormDataOrRespond(formData, cancelChildRequestSchema);
  if (!result.success) {
    return result.response;
  }
  if (me?.isChild) {
    return data(
      { error: "Child accounts cannot manage child requests." },
      { status: 403 }
    );
  }
  const res = await cancelChildLinkRequest(
    me?.npub ?? "",
    result.data.childNpub
  );
  if (!res.ok) {
    return data({ error: res.reason }, { status: 400 });
  }
  return { success: true };
}

async function handleUnlinkParent(
  userId: string,
  me: Awaited<ReturnType<typeof getUserBasicInfo>>
) {
  if (!me?.isChild) {
    return data(
      { error: "This account is not a child account." },
      { status: 400 }
    );
  }
  if (!me.npub) {
    return data({ error: "User npub not found" }, { status: 400 });
  }
  const res = await unlinkParent(me.npub);
  if (!res.ok) {
    return data({ error: res.reason }, { status: 400 });
  }
  if (currentDeployment().mode === "self-hosted") return { success: true };
  // Demote child back to free plan
  try {
    await updateUserSubscription(
      userId,
      "free",
      `free_child_unlink_${Date.now()}_${userId}`
    );
  } catch (e) {
    logWarning("Failed to demote child to free after unlink", {
      userId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
  return { success: true };
}

async function handleUnlinkChild(
  formData: FormData,
  me: Awaited<ReturnType<typeof getUserBasicInfo>>
) {
  const result = validateFormDataOrRespond(formData, unlinkChildSchema);
  if (!result.success) {
    return result.response;
  }
  if (!me?.npub || me.isChild) {
    return data(
      { error: "Only a parent account can unlink a child." },
      { status: 403 }
    );
  }
  const res = await unlinkChildByParent(me.npub, result.data.childNpub);
  if (!res.ok) {
    return data({ error: res.reason }, { status: 400 });
  }
  if (currentDeployment().mode === "self-hosted") return { success: true };
  // Demote child to free plan
  try {
    const childId = await getUserIdByNpub(result.data.childNpub);
    if (childId) {
      await updateUserSubscription(
        childId,
        "free",
        `free_child_unlink_${Date.now()}_${childId}`
      );
    }
  } catch (e) {
    logWarning("Failed to demote unlinked child to free", {
      childNpub: result.data.childNpub,
      error: e instanceof Error ? e.message : String(e),
    });
  }
  return { success: true };
}

export async function handleAccountsAction(
  userId: string,
  action: string,
  formData: FormData
) {
  const me = await getUserBasicInfo(userId);
  const sub = await getUserSubscription(userId);
  const planName = sub?.Plan?.name ?? "";
  const planId = (sub?.planId ?? "").toLowerCase();
  const parsedPlanType = parseCommercialPlanType(planId || planName);
  const commercialPlanType = parsedPlanType ?? "free";
  if (!parsedPlanType && (planId || planName)) {
    logWarning("Invalid subscription plan in accounts action", {
      userId,
      planId: planId || null,
      planName: planName || null,
    });
  }
  const hasAccountsAccess = multiAccountAccess(
    getCanonicalPlanPolicy(commercialPlanType).accountsIncluded
  );

  const hosted = currentDeployment().mode === "hosted";
  const requiresLinkedAccountsAccess =
    action === "search_accounts" ||
    action === "request_child" ||
    (hosted &&
      (action === "cancel_child_request" || action === "unlink_child"));
  if (requiresLinkedAccountsAccess && !hasAccountsAccess) {
    return data(
      {
        error: hosted
          ? "Accounts management requires a plan with multi-account access."
          : "The linked-account limit for this installation prevents adding another account.",
      },
      { status: 403 }
    );
  }

  if (action === "respond_child_request") {
    if (!me?.npub) {
      return data({ error: "User npub not found" }, { status: 400 });
    }
    return handleDashboardAction(formData, userId, me.npub);
  }

  if (action === "search_accounts") {
    return handleSearchAccounts(formData, me);
  }

  if (action === "request_child") {
    return handleRequestChild(formData, me);
  }

  if (action === "cancel_child_request") {
    return handleCancelChildRequest(formData, me);
  }

  if (action === "unlink_parent") {
    return handleUnlinkParent(userId, me);
  }

  if (action === "unlink_child") {
    return handleUnlinkChild(formData, me);
  }

  return null;
}
