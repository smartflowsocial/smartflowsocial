import { beforeEach, describe, expect, it, vi } from "vitest";

import { runSubscriptionNotifications } from "~/features/payments/services/subscription-notification-runner.server";

const dependencies = vi.hoisted(() => ({
  users: vi.fn(),
  price: vi.fn(),
  intents: vi.fn(),
  deliver: vi.fn(),
}));
vi.mock(
  "~/features/payments/repositories/subscription-notification.repository.server",
  () => ({
    findUsersForBillingNotifications: dependencies.users,
  })
);
vi.mock("~/features/payments/data/payment.queries.server", () => ({
  getPlanPriceSats: dependencies.price,
}));
vi.mock(
  "~/features/payments/services/subscription-notification-policy.server",
  () => ({
    computeDueNotificationIntents: dependencies.intents,
  })
);
vi.mock(
  "~/features/payments/services/subscription-notification-delivery.server",
  () => ({
    deliverSubscriptionNotificationDm: dependencies.deliver,
  })
);

const now = new Date("2027-01-01T12:00:00Z");
const user = {
  id: "buyer",
  npub: "disposable",
  nwcEnabled: true,
  Subscription: {
    id: "subscription",
    planId: "creator",
    billingCadence: "yearly",
    paymentMethod: "nwc_auto_renew",
    renewalMode: "fixed_auto_renew",
    renewalPriceSats: 100000,
    Plan: { enableLifetimeAccess: false },
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  dependencies.users.mockResolvedValue([user]);
  dependencies.intents.mockReturnValue([
    { eventType: "pre_expiry", dedupeKey: "reminder" },
  ]);
  dependencies.deliver.mockResolvedValue({ ok: true });
});

describe("subscription renewal reminders", () => {
  it("includes the accepted fixed price when the current yearly offer matches", async () => {
    dependencies.price.mockResolvedValue(100000);
    expect(await runSubscriptionNotifications(now)).toMatchObject({ sent: 1 });
    expect(dependencies.price).toHaveBeenCalledExactlyOnceWith({
      planId: "creator",
      billingCadence: "yearly",
      accessDurationMonths: 12,
      paymentMethod: "nwc_auto_renew",
    });
    expect(dependencies.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        renewalTerms: { amountSats: 100000, cadence: "yearly" },
      })
    );
  });

  it("treats a changed offer as manual even with a connected wallet", async () => {
    dependencies.price.mockResolvedValue(110000);
    await runSubscriptionNotifications(now);
    expect(dependencies.intents).toHaveBeenCalledWith(
      expect.objectContaining({
        subscription: expect.objectContaining({
          renewalMode: "manual",
        }) as unknown,
      })
    );
    expect(dependencies.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ renewalTerms: undefined })
    );
  });

  it("skips a Founder and sends manual renewal reminders without quoting a renewal", async () => {
    dependencies.users.mockResolvedValue([
      {
        ...user,
        Subscription: {
          ...user.Subscription,
          Plan: { enableLifetimeAccess: true },
        },
      },
      {
        ...user,
        Subscription: { ...user.Subscription, renewalMode: "manual" },
      },
    ]);
    expect(await runSubscriptionNotifications(now)).toMatchObject({
      usersScanned: 2,
      sent: 1,
    });
    expect(dependencies.price).not.toHaveBeenCalled();
  });
});
