import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/features/payments/data", () => ({
  ensureUserHasFreePlan: vi.fn(),
  getUserSubscription: vi.fn(),
}));

vi.mock("~/features/user", () => ({
  getUserById: vi.fn(),
}));

import {
  ensureUserHasFreePlan,
  getUserSubscription,
} from "~/features/payments/data";
import {
  hasDetailedAnalyticsAccess,
  isSubscriptionActiveForGating,
  requireAnySubscription,
  requireDashboardSubscriptionContext,
} from "~/features/payments/subscriptions.server";
import { getUserById } from "~/features/user";

describe("disabled accounts can open the dashboard", () => {
  beforeEach(() => {
    vi.mocked(ensureUserHasFreePlan).mockReset();
    vi.mocked(ensureUserHasFreePlan).mockResolvedValue(undefined);
    vi.mocked(getUserSubscription).mockReset();
    vi.mocked(getUserSubscription).mockResolvedValue(null);
    vi.mocked(getUserById).mockReset();
    vi.mocked(getUserById).mockResolvedValue({
      id: "user-1",
      isEnabled: false,
      npub: "npub1example",
      nwcEnabled: false,
      encryptedNwc: null,
    } as unknown as Awaited<ReturnType<typeof getUserById>>);
  });

  it("does not redirect a disabled user away from the dashboard", async () => {
    await expect(
      requireDashboardSubscriptionContext("user-1")
    ).resolves.toMatchObject({
      user: { id: "user-1", isEnabled: false },
    });
  });

  it("does not redirect a disabled user who only needs a subscription record", async () => {
    await expect(requireAnySubscription("user-1")).resolves.toBeUndefined();
    expect(ensureUserHasFreePlan).toHaveBeenCalledWith("user-1");
  });
});

describe("Analytics and managed subscription access", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.mocked(getUserSubscription).mockReset();
  });

  it("allows local Analytics without provisioning managed access", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "self_hosted");
    vi.mocked(getUserSubscription).mockResolvedValue(null);
    await expect(hasDetailedAnalyticsAccess("viewer")).resolves.toBe(true);
    expect(getUserSubscription).not.toHaveBeenCalled();
    await expect(isSubscriptionActiveForGating("viewer")).resolves.toBe(false);
  });

  it.each([
    { planId: "free", currentPeriodEnd: null, allowed: false },
    {
      planId: "creator",
      currentPeriodEnd: new Date("2099-01-01"),
      allowed: true,
    },
    {
      planId: "creator",
      currentPeriodEnd: new Date("2000-01-01"),
      allowed: false,
    },
  ])(
    "preserves hosted Analytics access for $planId ($allowed)",
    async ({ planId, currentPeriodEnd, allowed }) => {
      vi.stubEnv("SFS_DEPLOYMENT_MODE", "hosted");
      vi.mocked(getUserSubscription, { partial: true }).mockResolvedValue({
        planId,
        currentPeriodEnd,
        status: "ACTIVE",
      });
      await expect(hasDetailedAnalyticsAccess("viewer")).resolves.toBe(allowed);
    }
  );
});
