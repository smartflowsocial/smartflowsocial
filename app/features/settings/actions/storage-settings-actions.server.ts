/**
 * Storage settings action handlers
 */

import { data } from "react-router";

import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import { isSubscriptionActiveForGating } from "~/features/payments/subscriptions.server";
import {
  resolveUploadProviderWithTierDefaults,
  updateUserUploadProviderSettings,
  updateUserEnableMirrorBlossom,
  updateUserMirrorUploadUrls,
} from "~/features/user";
import { BRAND_BLOSSOM_LABEL } from "~/lib/brand";
import { isSelfHostedS3Available } from "~/lib/env.server";
import {
  updateUploadProviderSchema,
  updateBlossomMirrorsSchema,
  validateFormDataOrRespond,
} from "~/lib/validation";

export async function handleStorageSettingsAction(
  userId: string,
  action: string,
  formData: FormData
) {
  if (action === "update_upload_provider") {
    const result = validateFormDataOrRespond(
      formData,
      updateUploadProviderSchema
    );
    if (!result.success) {
      return result.response;
    }
    const hosted = currentDeployment().mode === "hosted";
    if (!hosted && result.data.uploadProvider === "BLOSSOM_SFS") {
      return data(
        {
          success: false,
          error: "Select a media provider configured for this installation.",
        },
        { status: 403 }
      );
    }
    const isPaidActive =
      hosted && (await isSubscriptionActiveForGating(userId));
    if (!isPaidActive && result.data.uploadProvider === "BLOSSOM_SFS") {
      return data(
        {
          success: false,
          error: `${BRAND_BLOSSOM_LABEL} requires an active paid subscription. Upgrade to select it.`,
        },
        { status: 403 }
      );
    }
    const resolvedProvider = resolveUploadProviderWithTierDefaults({
      persistedProvider: result.data.uploadProvider,
      isPaidActive,
      selfHostedS3Available: isSelfHostedS3Available(),
    });
    await updateUserUploadProviderSettings(
      userId,
      resolvedProvider,
      result.data.customBlossomUrl
    );
    return {
      success: true,
      uploadProvider: resolvedProvider,
      customBlossomUrl:
        resolvedProvider === "BLOSSOM_CUSTOM"
          ? result.data.customBlossomUrl
          : null,
      invalidateUploadProviderCache: true,
    };
  }

  if (action === "update_blossom_mirrors") {
    const result = validateFormDataOrRespond(
      formData,
      updateBlossomMirrorsSchema
    );
    if (!result.success) {
      return result.response;
    }
    await updateUserEnableMirrorBlossom(
      userId,
      result.data.enableMirrorBlossom
    );
    await updateUserMirrorUploadUrls(userId, result.data.mirrorUrls);
    return {
      success: true,
      invalidateUploadProviderCache: true,
    };
  }

  return null;
}
