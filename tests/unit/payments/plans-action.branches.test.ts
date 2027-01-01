import { beforeEach, describe, expect, it, vi } from "vitest";

interface SessionUser {
  id: string;
  isChild: boolean;
}

interface PlanRow {
  id: string;
  isActive: boolean;
  purchasable: boolean;
  planBillingModel: "free" | "recurring" | "lifetime" | "disabled";
  founderSeatCap: number | null;
  price: number;
}

interface InvoiceParams {
  planId: string;
  userId: string;
  description: string;
  expectedAmountSats?: number;
  billingCadence: "monthly" | "yearly";
  accessDurationMonths: number;
  billingPaymentMethod:
    "nwc_auto_renew" | "lightning_one_time" | "btc_btcpay_onchain";
}

interface InvoiceResult {
  invoice: string;
  paymentHash: string;
  amount: number;
  amountUsd: number;
  paymentId: string;
  expiresAt: Date;
  planName: string;
  planId: string;
  checkoutKind?: "lightning" | "btcpay";
}

interface PaymentStatus {
  paid: boolean;
  status: string;
  paidAt?: Date;
}

interface PriceParams {
  planId: string;
  billingCadence: "monthly" | "yearly";
  accessDurationMonths: number;
  paymentMethod: "nwc_auto_renew" | "lightning_one_time" | "btc_btcpay_onchain";
}

interface VerifyResult {
  success: boolean;
  paid: boolean;
}

const acceptedWallet = {
  paymentMode: "auto_renew",
  acceptRenewal: "yes",
  expectedAmountSats: "25000",
  nwcString: `nostr+walletconnect://${"a".repeat(64)}?relay=wss%3A%2F%2Fexample.invalid&secret=${"b".repeat(64)}`,
};

const EXPIRES = new Date("2099-03-01T00:00:00.000Z");

const auth = vi.hoisted(() => ({
  requireUser: vi.fn(async (_request: Request): Promise<SessionUser> => ({
    id: "user-1",
    isChild: false,
  })),
}));

const btcpay = vi.hoisted(() => ({
  isBtcpayConfigured: vi.fn((): boolean => true),
}));

const payments = vi.hoisted(() => ({
  getPaymentUserId: vi.fn(
    async (_id: string): Promise<string | null> => "user-1"
  ),
  checkPaymentStatus: vi.fn(
    async (_paymentId: string): Promise<PaymentStatus> => ({
      paid: false,
      status: "PENDING",
    })
  ),
  countActiveSubscriptionsForPlan: vi.fn(
    async (_planId: string): Promise<number> => 0
  ),
  createPlanInvoice: vi.fn(
    async (_params: InvoiceParams): Promise<InvoiceResult> => {
      throw new Error("createPlanInvoice mock was not armed");
    }
  ),
  getPlanById: vi.fn(async (_planId: string): Promise<PlanRow | null> => null),
  getPlanPriceUsd: vi.fn(
    async (_params: PriceParams): Promise<number | null> => null
  ),
  getUserSubscription: vi.fn(
    async (
      _userId: string
    ): Promise<{ planId: string | null; status: string } | null> => null
  ),
  manuallyVerifyPayment: vi.fn(
    async (_paymentId: string): Promise<VerifyResult> => ({
      success: true,
      paid: true,
    })
  ),
}));

const nwc = vi.hoisted(() => {
  class NwcChargeError extends Error {
    readonly kind: string;

    constructor(kind: string, message: string) {
      super(message);
      this.name = "NwcChargeError";
      this.kind = kind;
    }
  }

  return {
    NwcChargeError,
    nwcChargeFailureNotice: vi.fn(
      (kind: string): string => `Wallet notice: ${kind}`
    ),
    payBolt11WithUserNwc: vi.fn(
      async (_connection: string, _invoice: string): Promise<void> => undefined
    ),
  };
});

const walletCharge = vi.hoisted(() => ({
  claimCheckoutWalletCharge: vi.fn(),
  clearSubscriptionWalletCharge: vi.fn(),
}));
vi.mock(
  "~/features/payments/repositories/subscription-renewal-data.server",
  () => walletCharge
);

const users = vi.hoisted(() => ({
  getDecryptedUserNWC: vi.fn(
    async (_userId: string): Promise<string | null> => "stored-nwc"
  ),
  touchUserNwcLastUsed: vi.fn(
    async (_userId: string): Promise<void> => undefined
  ),
  updateUserNWC: vi.fn(
    async (_userId: string, _connection: string, _enabled: boolean) => ({
      nwcAuthorizationVersion: 7,
    })
  ),
}));

const logger = vi.hoisted(() => ({
  logError: vi.fn(
    (_error: unknown, _context?: Record<string, unknown>): void => undefined
  ),
}));

const events = vi.hoisted(() => ({
  trackProductEvent: vi.fn(
    (_name: string, _props?: Record<string, unknown>): void => undefined
  ),
}));

const actionErrors = vi.hoisted(() => ({
  handleActionError: vi.fn((_error: unknown): Response | null =>
    Response.json({ message: "checked failed" })
  ),
}));

vi.mock("~/features/auth/session.server", () => ({
  requireUser: auth.requireUser,
}));
vi.mock("~/features/payments/btcpay.server", () => ({
  isBtcpayConfigured: btcpay.isBtcpayConfigured,
}));
vi.mock("~/features/payments/data", () => ({
  PlanBillingModel: {
    free: "free",
    recurring: "recurring",
    lifetime: "lifetime",
    disabled: "disabled",
  },
  checkPaymentStatus: payments.checkPaymentStatus,
  getPaymentUserId: payments.getPaymentUserId,
  countActiveSubscriptionsForPlan: payments.countActiveSubscriptionsForPlan,
  createPlanInvoice: payments.createPlanInvoice,
  getPlanById: payments.getPlanById,
  getPlanPriceUsd: payments.getPlanPriceUsd,
  getUserSubscription: payments.getUserSubscription,
  manuallyVerifyPayment: payments.manuallyVerifyPayment,
}));
vi.mock("~/features/payments/services/nwc-user-pay.server", () => ({
  NwcChargeError: nwc.NwcChargeError,
  nwcChargeFailureNotice: nwc.nwcChargeFailureNotice,
  payBolt11WithUserNwc: nwc.payBolt11WithUserNwc,
}));
vi.mock("~/features/user", () => ({
  getDecryptedUserNWC: users.getDecryptedUserNWC,
  touchUserNwcLastUsed: users.touchUserNwcLastUsed,
  updateUserNWC: users.updateUserNWC,
}));
vi.mock("~/lib/error-handler.server", () => ({
  handleActionError: actionErrors.handleActionError,
}));
vi.mock("~/lib/error-logger.server", () => logger);
vi.mock("~/lib/product-events.server", () => events);

import { LINKED_CHILD_BILLING_ERROR } from "~/features/payments/linked-account-subscription";
import { handlePlansAction } from "~/features/payments/services/plans-action.server";
import { ExternalServiceError } from "~/lib/errors";

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

function postRequest(): Request {
  return new Request("https://app.example/plans", { method: "POST" });
}

function planRow(overrides: Partial<PlanRow> = {}): PlanRow {
  return {
    id: "pro",
    isActive: true,
    purchasable: true,
    planBillingModel: "recurring",
    founderSeatCap: null,
    price: 20,
    ...overrides,
  };
}

function invoiceResult(overrides: Partial<InvoiceResult> = {}): InvoiceResult {
  return {
    invoice: "lnbc1invoice",
    paymentHash: "hash",
    amount: 1000,
    amountUsd: 20,
    paymentId: "pay_1",
    expiresAt: EXPIRES,
    planName: "Pro",
    planId: "pro",
    checkoutKind: "lightning",
    ...overrides,
  };
}

function checkoutPayload(paymentMode: string, checkoutKind: string) {
  return {
    success: true,
    paymentMode,
    invoice: "lnbc1invoice",
    paymentHash: "hash",
    amount: 1000,
    paymentId: "pay_1",
    expiresAt: EXPIRES.toISOString(),
    planName: "Pro",
    planId: "pro",
    checkoutKind,
  };
}

async function select(entries: Record<string, string> = {}) {
  return handlePlansAction(
    form({ intent: "select_plan", planId: "pro", ...entries }),
    postRequest()
  );
}

function invoiceCall(): InvoiceParams {
  const params = payments.createPlanInvoice.mock.calls[0]?.[0];
  if (!params) throw new Error("createPlanInvoice was not called");
  return params;
}

describe("handlePlansAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    auth.requireUser.mockResolvedValue({ id: "user-1", isChild: false });
    btcpay.isBtcpayConfigured.mockReturnValue(true);
    payments.getPlanById.mockResolvedValue(planRow());
    payments.getPlanPriceUsd.mockResolvedValue(20);
    payments.createPlanInvoice.mockResolvedValue(invoiceResult());
    payments.getUserSubscription.mockResolvedValue(null);
    payments.countActiveSubscriptionsForPlan.mockResolvedValue(0);
    payments.manuallyVerifyPayment.mockResolvedValue({
      success: true,
      paid: true,
    });
    payments.checkPaymentStatus.mockResolvedValue({
      paid: false,
      status: "PENDING",
    });
    users.getDecryptedUserNWC.mockResolvedValue("stored-nwc");
    users.updateUserNWC.mockResolvedValue({ nwcAuthorizationVersion: 7 });
    walletCharge.claimCheckoutWalletCharge.mockResolvedValue(true);
    nwc.nwcChargeFailureNotice.mockImplementation(
      (kind: string) => `Wallet notice: ${kind}`
    );
    actionErrors.handleActionError.mockImplementation(() =>
      Response.json({ message: "checked failed" })
    );
  });

  it("rejects hosted checkout on a self-hosted process before creating an invoice", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "self_hosted");
    try {
      await expect(select()).resolves.toMatchObject({ init: { status: 403 } });
      expect(auth.requireUser).not.toHaveBeenCalled();
      expect(payments.createPlanInvoice).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("returns the validation response for a missing or illegal form", async () => {
    const missing = await handlePlansAction(new FormData(), postRequest());
    expect(missing).toBeInstanceOf(Response);
    if (!(missing instanceof Response)) throw new Error("expected Response");
    expect(missing.status).toBe(400);
    expect(await missing.text()).toContain("intent");

    const yearly = await select({
      paymentMode: "btc_onchain",
      billingCadence: "monthly",
    });
    expect(yearly).toBeInstanceOf(Response);
    if (!(yearly instanceof Response)) throw new Error("expected Response");
    expect(await yearly.text()).toContain(
      "billingCadence: Bitcoin on-chain checkout is only available with yearly billing."
    );

    const blank = await handlePlansAction(
      form({ intent: "check_payment", paymentId: "" }),
      postRequest()
    );
    expect(blank).toBeInstanceOf(Response);
    if (!(blank instanceof Response)) throw new Error("expected Response");
    expect(await blank.text()).toContain("paymentId: Payment ID is required");
    expect(auth.requireUser).not.toHaveBeenCalled();
  });

  it("reports a completed payment and an unpaid one", async () => {
    const paidAt = new Date("2099-04-01T00:00:00.000Z");
    payments.checkPaymentStatus.mockResolvedValueOnce({
      paid: true,
      status: "COMPLETED",
      paidAt,
    });
    await expect(
      handlePlansAction(
        form({ intent: "check_payment", paymentId: "pay_1" }),
        postRequest()
      )
    ).resolves.toEqual({
      success: true,
      paid: true,
      paidAt,
      message: "Payment completed successfully!",
    });
    expect(events.trackProductEvent).toHaveBeenCalledWith(
      "checkout_payment_status_checked",
      { paymentId: "pay_1" }
    );

    payments.checkPaymentStatus.mockResolvedValueOnce({
      paid: false,
      status: "PENDING",
    });
    await expect(
      handlePlansAction(
        form({ intent: "check_payment", paymentId: "pay_2" }),
        postRequest()
      )
    ).resolves.toMatchObject({ success: true, paid: false, status: "PENDING" });
  });

  it("reads a handler message and falls back when the body has none", async () => {
    payments.checkPaymentStatus.mockRejectedValueOnce(new Error("missing"));
    actionErrors.handleActionError.mockReturnValueOnce(
      Response.json({ message: "Card declined" })
    );
    await expect(
      handlePlansAction(
        form({ intent: "check_payment", paymentId: "pay_1" }),
        postRequest()
      )
    ).resolves.toEqual({ success: false, error: "Card declined" });
    const thrown = actionErrors.handleActionError.mock.calls[0]?.[0];
    expect(thrown).toBeInstanceOf(Error);
    if (!(thrown instanceof Error)) throw new Error("expected Error");
    expect(thrown.message).toBe("missing");

    payments.checkPaymentStatus.mockRejectedValueOnce("status down");
    actionErrors.handleActionError.mockReturnValueOnce(
      Response.json({ message: "" })
    );
    await expect(
      handlePlansAction(
        form({ intent: "check_payment", paymentId: "pay_1" }),
        postRequest()
      )
    ).resolves.toEqual({ success: false, error: "" });
    expect(actionErrors.handleActionError.mock.calls[1]?.[0]).toBe(
      "status down"
    );

    for (const body of [null, ["nope"], { message: 5 }, { error: "x" }]) {
      payments.checkPaymentStatus.mockRejectedValueOnce(new Error("missing"));
      actionErrors.handleActionError.mockReturnValueOnce(Response.json(body));
      await expect(
        handlePlansAction(
          form({ intent: "check_payment", paymentId: "pay_1" }),
          postRequest()
        )
      ).resolves.toEqual({
        success: false,
        error: "Failed to check payment status",
      });
    }

    payments.checkPaymentStatus.mockRejectedValueOnce(new Error("missing"));
    actionErrors.handleActionError.mockReturnValueOnce(null);
    await expect(
      handlePlansAction(
        form({ intent: "check_payment", paymentId: "pay_1" }),
        postRequest()
      )
    ).resolves.toEqual({
      success: false,
      error: "Failed to check payment status",
    });
  });

  it("returns the same response for someone else's payment and an absent payment", async () => {
    payments.getPaymentUserId
      .mockResolvedValueOnce("other-user")
      .mockResolvedValueOnce(null);
    const lookup = () =>
      handlePlansAction(
        form({ intent: "check_payment", paymentId: "pay_1" }),
        postRequest()
      );
    const notFound = {
      success: false,
      error: "Payment not found",
      status: 404,
    };
    await expect(lookup()).resolves.toEqual(notFound);
    await expect(lookup()).resolves.toEqual(notFound);
    expect(payments.checkPaymentStatus).not.toHaveBeenCalled();
  });

  it("blocks a linked child before opening checkout", async () => {
    auth.requireUser.mockResolvedValueOnce({ id: "child-1", isChild: true });
    await expect(select()).resolves.toEqual({
      success: false,
      error: LINKED_CHILD_BILLING_ERROR,
      status: 400,
    });
    expect(events.trackProductEvent).not.toHaveBeenCalled();
    expect(payments.createPlanInvoice).not.toHaveBeenCalled();
  });

  it("activates the free plan", async () => {
    payments.createPlanInvoice.mockResolvedValueOnce(
      invoiceResult({ invoice: "free_plan" })
    );
    await expect(select({ planId: "free" })).resolves.toEqual({
      redirect: "/dashboard?planActivated=true",
    });
    expect(invoiceCall()).toMatchObject({
      planId: "free",
      billingCadence: "monthly",
      accessDurationMonths: 1,
      billingPaymentMethod: "lightning_one_time",
    });
  });

  it("does not submit wallet auto-renewal if approval or a connection is missing", async () => {
    await expect(
      select({ paymentMode: "auto_renew", nwcString: "wallet" })
    ).resolves.toMatchObject({ status: 400 });
    await expect(
      select({ paymentMode: "auto_renew", acceptRenewal: "yes" })
    ).resolves.toMatchObject({ status: 400 });
    expect(payments.createPlanInvoice).not.toHaveBeenCalled();
    expect(users.updateUserNWC).not.toHaveBeenCalled();
  });

  it("charges a reviewed wallet invoice only after a claim for the saved wallet version", async () => {
    await expect(select(acceptedWallet)).resolves.toMatchObject({
      success: true,
      paid: true,
    });
    expect(invoiceCall()).toMatchObject({
      expectedAmountSats: 25000,
      billingPaymentMethod: "nwc_auto_renew",
    });
    expect(
      walletCharge.claimCheckoutWalletCharge
    ).toHaveBeenCalledExactlyOnceWith("pay_1", 7);
    expect(walletCharge.claimCheckoutWalletCharge).toHaveBeenCalledBefore(
      nwc.payBolt11WithUserNwc
    );
  });

  it("tells the user to reconcile the existing invoice if the charge claim was lost", async () => {
    walletCharge.claimCheckoutWalletCharge.mockResolvedValue(false);
    await expect(select(acceptedWallet)).resolves.toMatchObject({
      success: false,
      status: 409,
    });
    expect(nwc.payBolt11WithUserNwc).not.toHaveBeenCalled();
  });

  it("releases a claimed checkout only after an explicit wallet rejection", async () => {
    nwc.payBolt11WithUserNwc.mockRejectedValue(
      new nwc.NwcChargeError("wallet_rejected", "Wallet limit")
    );
    await expect(select(acceptedWallet)).resolves.toMatchObject({
      success: false,
      status: 502,
    });
    expect(
      walletCharge.clearSubscriptionWalletCharge
    ).toHaveBeenCalledExactlyOnceWith("pay_1");
  });

  it("preserves an explicit checkout kind and logs invoice failures", async () => {
    payments.createPlanInvoice.mockResolvedValueOnce(
      invoiceResult({ checkoutKind: "btcpay" })
    );
    await expect(select()).resolves.toEqual(
      checkoutPayload("manual", "btcpay")
    );

    payments.createPlanInvoice.mockRejectedValueOnce(
      new ExternalServiceError("upstream", 502)
    );
    await expect(select()).resolves.toEqual({ error: "upstream", status: 502 });
    expect(logger.logError.mock.calls.at(-1)?.[1]).toEqual({
      userId: "user-1",
      planId: "pro",
      message: "Error creating plan invoice",
    });

    payments.createPlanInvoice.mockRejectedValueOnce("plan string");
    await expect(select()).resolves.toEqual({
      error: "Failed to create payment invoice",
      status: 500,
    });
    const stringError = logger.logError.mock.calls.at(-1)?.[0];
    expect(stringError).toBeInstanceOf(Error);
    if (!(stringError instanceof Error)) throw new Error("expected Error");
    expect(stringError.message).toBe("plan string");

    const coded = new Error("coded");
    Object.assign(coded, { statusCode: "503" });
    payments.createPlanInvoice.mockRejectedValueOnce(coded);
    await expect(select()).resolves.toEqual({ error: "coded", status: 500 });

    auth.requireUser.mockRejectedValue(new Error("no session"));
    await expect(select()).resolves.toEqual({
      error: "no session",
      status: 500,
    });
    expect(logger.logError.mock.calls.at(-1)?.[1]).toEqual({
      userId: undefined,
      planId: "pro",
      message: "Error creating plan invoice",
    });

    actionErrors.handleActionError.mockImplementation(() => {
      throw new Error("handler blew up");
    });
    payments.checkPaymentStatus.mockRejectedValue(new Error("missing"));
    auth.requireUser.mockResolvedValue({ id: "user-1", isChild: false });
    await expect(
      handlePlansAction(
        form({ intent: "check_payment", paymentId: "pay_1" }),
        postRequest()
      )
    ).resolves.toEqual({ error: "handler blew up", status: 500 });
    expect(logger.logError.mock.calls.at(-1)?.[1]).toEqual({
      userId: "user-1",
      planId: undefined,
      message: "Error creating plan invoice",
    });
  });
});
