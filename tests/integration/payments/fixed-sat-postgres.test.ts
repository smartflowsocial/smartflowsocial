import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createPlanInvoice } from "~/features/payments/data/payment-plan-invoice.server";
import { handlePaymentCompleted } from "~/features/payments/data/payment.handlers.server";
import type * as EnvModule from "~/lib/env.server";
import { prisma } from "~/lib/prisma.server";

const provider = vi.hoisted(() => ({ invoice: vi.fn(), validate: vi.fn() }));
vi.mock("@getalby/sdk/lnclient", () => ({
  LN: class {
    requestPayment = provider.invoice;
  },
  SATS: (sats: number) => ({ sats }),
}));
vi.mock("~/features/referral/bolt11-invoice.server", () => ({
  assertBolt11MatchesAuthorizedAmount: provider.validate,
}));
vi.mock("~/lib/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof EnvModule>();
  return {
    ...actual,
    env: { ...actual.env, OWNER_NWC: "nostr+walletconnect://disposable" },
  };
});
vi.mock("~/infra/blastr/entitlement-sync.server", () => ({
  afterSubscriptionUpdated: vi.fn(),
}));
vi.mock("~/features/referral/record-referral-earning.server", () => ({
  recordReferralEarningIfAny: vi.fn(),
}));

const enabled = process.env["RUN_FIXED_SAT_DB_TESTS"] === "true";
const prefix = `fixed-sat-test-${randomUUID()}`;

async function fixture(suffix: string) {
  const id = `${prefix}-${suffix}`;
  return prisma.user.create({ data: { id, npub: id } });
}

describe.skipIf(!enabled)("fixed sat billing on disposable PostgreSQL", () => {
  beforeAll(() => {
    provider.invoice.mockImplementation(() => {
      const paymentHash = randomBytes(32).toString("hex");
      return {
        invoice: paymentHash,
        paymentHash,
        onPaid: () => ({ onTimeout: vi.fn() }),
      };
    });
    provider.validate.mockImplementation(
      ({
        invoice,
        authorizedSats,
      }: {
        invoice: string;
        authorizedSats: number;
      }) => ({
        ok: true,
        invoice,
        paymentHash: invoice,
        amountSats: authorizedSats,
        expiresAtMs: Date.now() + 1_800_000,
      })
    );
  });

  afterAll(async () => {
    await prisma.payment.deleteMany({
      where: { userId: { startsWith: prefix } },
    });
    await prisma.subscription.deleteMany({
      where: { userId: { startsWith: prefix } },
    });
    await prisma.user.deleteMany({ where: { id: { startsWith: prefix } } });
    await prisma.$disconnect();
  });

  it("serializes concurrent checkouts and applies a settled invoice only once", async () => {
    const user = await fixture("buyer");
    const terms = {
      userId: user.id,
      planId: "creator",
      expectedAmountSats: 10000,
    };
    const attempted = await Promise.allSettled([
      createPlanInvoice(terms),
      createPlanInvoice(terms),
    ]);
    const created = attempted.find((item) => item.status === "fulfilled");
    expect(created?.value.amount).toBe(10000);
    expect(attempted.filter((item) => item.status === "rejected")).toHaveLength(
      1
    );
    const paymentId = created?.value.paymentId ?? "";
    expect(await prisma.payment.count({ where: { userId: user.id } })).toBe(1);

    await Promise.all([
      handlePaymentCompleted(paymentId, user.id, "creator"),
      handlePaymentCompleted(paymentId, user.id, "creator"),
    ]);
    const active = await prisma.subscription.findUniqueOrThrow({
      where: { userId: user.id },
    });
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
    });
    expect(payment).toMatchObject({
      amount: 10000,
      amountUsd: null,
      status: "COMPLETED",
    });
    expect(active).toMatchObject({
      planId: "creator",
      amountSats: 10000n,
      amountUsd: null,
      renewalMode: "manual",
    });
    const earliest = active.currentPeriodStart!;
    const expected = new Date(earliest);
    expected.setMonth(expected.getMonth() + 1);
    expect(active.currentPeriodEnd).toEqual(expected);
  });

  it("accepts explicitly authorized terms and revokes them on a wallet change", async () => {
    const user = await fixture("wallet");
    const wallet = await prisma.user.update({
      where: { id: user.id },
      data: { nwcEnabled: true, encryptedNwc: "disposable-wallet-a" },
    });
    const invoice = await createPlanInvoice({
      userId: user.id,
      planId: "creator",
      expectedAmountSats: 10000,
      billingPaymentMethod: "nwc_auto_renew",
    });
    await prisma.payment.update({
      where: { id: invoice.paymentId },
      data: { nwcAuthorizationVersion: wallet.nwcAuthorizationVersion },
    });
    await handlePaymentCompleted(invoice.paymentId, user.id, "creator");
    expect(
      await prisma.subscription.findUnique({ where: { userId: user.id } })
    ).toMatchObject({
      renewalMode: "fixed_auto_renew",
      renewalPriceSats: 10000,
    });

    await prisma.user.update({
      where: { id: user.id },
      data: { encryptedNwc: "disposable-wallet-b" },
    });
    expect(
      await prisma.subscription.findUnique({ where: { userId: user.id } })
    ).toMatchObject({ renewalMode: "manual", renewalPriceSats: null });
    await prisma.subscription.update({
      where: { userId: user.id },
      data: { renewalMode: "auto_renew" },
    });
    expect(
      await prisma.subscription.findUnique({ where: { userId: user.id } })
    ).toMatchObject({ renewalMode: "manual", renewalPriceSats: null });
  });

  it("settles Founder as a lifetime grant with no renewal or period end", async () => {
    const user = await fixture("founder");
    const invoice = await createPlanInvoice({
      userId: user.id,
      planId: "founder",
      billingCadence: "yearly",
      expectedAmountSats: 1000000,
    });
    expect(
      await handlePaymentCompleted(invoice.paymentId, user.id, "founder")
    ).toBe(true);
    expect(
      await prisma.subscription.findUnique({ where: { userId: user.id } })
    ).toMatchObject({
      planId: "founder",
      status: "ACTIVE",
      currentPeriodEnd: null,
      nextPaymentDue: null,
      renewalMode: "manual",
      renewalPriceSats: null,
      amountSats: 1000000n,
    });
  });
  it("allocates the last Founder reservation to only one concurrent checkout", async () => {
    const active = await prisma.subscription.count({
      where: { planId: "founder", status: "ACTIVE" },
    });
    const seats = Array.from({ length: 20 - active }, (_, index) =>
      fixture(`seat-${index}`)
    );
    const owners = await Promise.all(seats);
    await prisma.subscription.createMany({
      data: owners.map(({ id }) => ({
        id: `sub-${id}`,
        userId: id,
        planId: "founder",
        status: "ACTIVE",
        startDate: new Date(),
      })),
    });
    const applicants = await Promise.all([
      fixture("last-seat-a"),
      fixture("last-seat-b"),
    ]);
    const results = await Promise.allSettled(
      applicants.map(({ id }) =>
        createPlanInvoice({
          userId: id,
          planId: "founder",
          billingCadence: "yearly",
          expectedAmountSats: 1000000,
        })
      )
    );
    expect(
      results.filter((result) => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(
      await prisma.payment.count({
        where: {
          userId: { in: applicants.map(({ id }) => id) },
          status: "PENDING",
        },
      })
    ).toBe(1);
  });
});
