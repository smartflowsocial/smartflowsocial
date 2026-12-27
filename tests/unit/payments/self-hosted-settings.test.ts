import { afterEach, describe, expect, it, vi } from "vitest";

const { getMediaAggregateForUser, updateUserUploadProviderSettings, isPaid } =
  vi.hoisted(() => ({
    getMediaAggregateForUser: vi.fn(async () => ({ _sum: { size: 128 } })),
    updateUserUploadProviderSettings: vi.fn(),
    isPaid: vi.fn(async () => true),
  }));

vi.mock("~/features/payments/subscriptions.server", () => ({
  isSubscriptionActiveForGating: isPaid,
}));
vi.mock("~/features/posts/repositories/entitlement-counts.server", () => ({
  countFutureScheduledItemsForUser: vi.fn(async () => 3),
}));
vi.mock("~/features/upload", () => ({ getMediaAggregateForUser }));
vi.mock("~/features/user", () => ({
  getUserBasicInfo: vi.fn(async () => ({ npub: "owner", isChild: false })),
  getConfirmedChildrenForParent: vi.fn(async () => [{ id: "linked" }]),
  resolveUploadProviderWithTierDefaults: vi.fn(() => "BLOSSOM_CUSTOM"),
  updateUserUploadProviderSettings,
}));
vi.mock("~/features/user/repositories/queue-types-data.server", () => ({
  countQueueTypesForUser: vi.fn(async () => 1),
}));

import { loadPlanUsageSnapshot } from "~/features/payments/services/plan-usage-snapshot.server";
import type { UserSubscription } from "~/features/payments/types";
import { handleStorageSettingsAction } from "~/features/settings/actions/storage-settings-actions.server";

const paid: UserSubscription = {
  status: "ACTIVE",
  planId: "creator",
  currentPeriodEnd: new Date("2099-01-01"),
};

describe("self-hosted settings", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("shows actual operator limits and omits the imported hosted storage quota", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "self_hosted");
    vi.stubEnv("SELF_HOSTED_MAX_FUTURE_SCHEDULED", "12");
    vi.stubEnv("SELF_HOSTED_MAX_ACCOUNTS", "3");
    await expect(loadPlanUsageSnapshot("owner", paid)).resolves.toMatchObject({
      planDisplayName: "Self-hosted",
      scheduledLimit: 12,
      scheduledUsed: 3,
      accountsLimit: 3,
      accountsUsed: 2,
      storageLimitBytes: null,
      storageUsedBytes: null,
      subscriptionExpiredForUi: false,
    });
    expect(getMediaAggregateForUser).not.toHaveBeenCalled();
  });

  it("keeps the hosted storage quota for an active hosted plan", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "hosted");
    await expect(loadPlanUsageSnapshot("owner", paid)).resolves.toMatchObject({
      storageUsedBytes: 128,
    });
    expect(getMediaAggregateForUser).toHaveBeenCalledWith("owner", {
      provider: "BLOSSOM_SFS",
    });
  });

  it("rejects managed media with a paid row and accepts an independent provider", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "self_hosted");
    const form = new FormData();
    form.set("uploadProvider", "BLOSSOM_SFS");
    await expect(
      handleStorageSettingsAction("owner", "update_upload_provider", form)
    ).resolves.toMatchObject({ init: { status: 403 } });
    expect(isPaid).not.toHaveBeenCalled();
    expect(updateUserUploadProviderSettings).not.toHaveBeenCalled();

    form.set("uploadProvider", "BLOSSOM_CUSTOM");
    form.set("customBlossomUrl", "https://media.example.test");
    await expect(
      handleStorageSettingsAction("owner", "update_upload_provider", form)
    ).resolves.toMatchObject({
      success: true,
      uploadProvider: "BLOSSOM_CUSTOM",
    });
    expect(updateUserUploadProviderSettings).toHaveBeenCalledWith(
      "owner",
      "BLOSSOM_CUSTOM",
      "https://media.example.test"
    );
  });
});
