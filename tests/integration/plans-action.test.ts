/**
 * Integration tests for plans action handlers
 *
 * Tests the action handler logic directly, without requiring a browser.
 * For UI interaction tests, see tests/e2e/subscription/billing-loader.cy.ts
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { asRouteResponse } from "../utils/action-test-helpers";
import { createFormData, TEST_USER_ID } from "../utils/test-helpers";

import { requireUser } from "~/features/auth/session.server";
import { isBtcpayConfigured } from "~/features/payments/btcpay.server";
import * as PaymentsData from "~/features/payments/data";
import { PlanBillingModel } from "~/features/payments/data/billing-models.server";
import { handlePlansAction } from "~/features/payments/services/plans-action.server";
import { updateUserNWC } from "~/features/user";
import { planSubscriptionDescription } from "~/lib/brand";

vi.mock("~/features/auth/session.server", () => ({
  requireUser: vi.fn(),
}));

vi.mock("~/features/payments/data", async (importOriginal) => {
  const actual = await importOriginal<typeof PaymentsData>();
  return {
    ...actual,
    createPlanInvoice: vi.fn(),
    checkPaymentStatus: vi.fn(),
    getPaymentUserId: vi.fn(async () => TEST_USER_ID),
    manuallyVerifyPayment: vi.fn(),
    getPlanPriceSats: vi.fn(),
    getPlanById: vi.fn(),
    countActiveSubscriptionsForPlan: vi.fn(),
    getUserSubscription: vi.fn(),
  };
});

vi.mock("~/features/payments/btcpay.server", () => ({
  isBtcpayConfigured: vi.fn(() => false),
}));

vi.mock("~/features/user", () => ({
  updateUserNWC: vi.fn(),
  getDecryptedUserNWC: vi.fn(),
  touchUserNwcLastUsed: vi.fn(),
}));

vi.mock("@getalby/sdk", () => ({
  NWCClient: class {
    payInvoice = vi.fn().mockResolvedValue({ preimage: "preimage" });
    close = vi.fn();
    constructor(_opts: unknown) {}
  },
}));

describe("Plans Action Handler", () => {
  /* eslint-disable @typescript-eslint/no-misused-promises -- mockImplementation returns Promise for async PaymentsData.getPlanById; beforeEach expects void */
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(PaymentsData.manuallyVerifyPayment).mockResolvedValue({
      success: true,
      paid: false,
      message: "Pending",
    });

    // Default mocks
    (requireUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: TEST_USER_ID,
      npub: "test-npub",
    });
    (isBtcpayConfigured as ReturnType<typeof vi.fn>).mockReturnValue(false);

    (PaymentsData.getPlanById as ReturnType<typeof vi.fn>).mockImplementation(
      (planId: string) => {
        if (planId === "teams") {
          return Promise.resolve({
            id: "teams",
            isActive: true,
            planBillingModel: PlanBillingModel.disabled,
            purchasable: false,
            founderSeatCap: null,
            price: 0,
          });
        }
        if (planId === "founder") {
          return Promise.resolve({
            id: "founder",
            isActive: true,
            planBillingModel: PlanBillingModel.lifetime,
            purchasable: true,
            founderSeatCap: 21,
            price: 899,
          });
        }
        return Promise.resolve({
          id: planId,
          isActive: true,
          planBillingModel: PlanBillingModel.recurring,
          purchasable: true,
          founderSeatCap: null,
          price: 7,
        });
      }
    );
    (
      PaymentsData.countActiveSubscriptionsForPlan as ReturnType<typeof vi.fn>
    ).mockResolvedValue(0);
    (
      PaymentsData.getUserSubscription as ReturnType<typeof vi.fn>
    ).mockResolvedValue(null);
  });
  /* eslint-enable @typescript-eslint/no-misused-promises */

  describe("Check Payment Status", () => {
    it("checks payment status for the signed-in owner", async () => {
      (
        PaymentsData.checkPaymentStatus as ReturnType<typeof vi.fn>
      ).mockResolvedValue({
        paid: true,
        paidAt: new Date("2024-01-01"),
        status: "paid",
      });

      const formData = createFormData({
        intent: "check_payment",
        paymentId: "payment-123",
      });

      const request = new Request("http://localhost:3000/plans");
      const result = await handlePlansAction(formData, request);

      expect(PaymentsData.checkPaymentStatus).toHaveBeenCalledWith(
        "payment-123"
      );
      expect(requireUser).toHaveBeenCalledWith(request);
      expect(result).toEqual({
        success: true,
        paid: true,
        paidAt: new Date("2024-01-01"),
        message: "Payment completed successfully!",
      });
    });

    it("requires a session before looking up payment status", async () => {
      const signIn = new Response(null, {
        status: 302,
        headers: { Location: "/login" },
      });
      vi.mocked(requireUser).mockRejectedValueOnce(signIn);
      const result = await handlePlansAction(
        createFormData({ intent: "check_payment", paymentId: "payment-123" }),
        new Request("http://localhost:3000/plans")
      );
      expect(result).toBe(signIn);
      expect(PaymentsData.getPaymentUserId).not.toHaveBeenCalled();
      expect(PaymentsData.checkPaymentStatus).not.toHaveBeenCalled();
    });

    it("should return unpaid status when payment not completed", async () => {
      (
        PaymentsData.checkPaymentStatus as ReturnType<typeof vi.fn>
      ).mockResolvedValue({
        paid: false,
        status: "pending",
        message: "Pending",
      });

      const formData = createFormData({
        intent: "check_payment",
        paymentId: "payment-123",
      });

      const request = new Request("http://localhost:3000/plans");
      const result = await handlePlansAction(formData, request);

      expect(result).toEqual({
        success: true,
        paid: false,
        status: "pending",
        message: "Pending",
      });
    });

    it("should return error when paymentId is missing", async () => {
      const formData = createFormData({
        intent: "check_payment",
      });

      const request = new Request("http://localhost:3000/plans");
      const result = await handlePlansAction(formData, request);

      // Zod validation returns Response with error
      expect(result).toBeInstanceOf(Response);
      const data = (await (await asRouteResponse(result)).json()) as {
        error?: string;
        success?: boolean;
      };
      expect(data).toHaveProperty("error");
      expect(String(data.error)).toBeTruthy();
      expect(PaymentsData.checkPaymentStatus).not.toHaveBeenCalled();
    });

    it("should handle payment status check errors gracefully", async () => {
      (
        PaymentsData.checkPaymentStatus as ReturnType<typeof vi.fn>
      ).mockRejectedValue(new Error("Payment not found"));

      const formData = createFormData({
        intent: "check_payment",
        paymentId: "invalid-payment",
      });

      const request = new Request("http://localhost:3000/plans");
      const result = await handlePlansAction(formData, request);

      expect(result).toEqual({
        success: false,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- Jest expect matchers have complex types
        error: expect.any(String),
      });
    });
  });

  describe("Select Plan Action", () => {
    it("passes the reviewed total and selected term to the server invoice path", async () => {
      vi.mocked(PaymentsData.createPlanInvoice).mockResolvedValue({
        invoice: "lnbc-test",
        paymentHash: "hash",
        amount: 60000,
        paymentId: "payment-123",
        expiresAt: new Date("2099-12-31"),
        planName: "Creator",
        planId: "creator",
      });
      const result = await handlePlansAction(
        createFormData({
          intent: "select_plan",
          planId: "creator",
          paymentMode: "manual",
          billingCadence: "monthly",
          accessDurationMonths: "6",
          expectedAmountSats: "60000",
        }),
        new Request("http://localhost:3000/plans")
      );
      expect(PaymentsData.createPlanInvoice).toHaveBeenCalledWith({
        description: planSubscriptionDescription,
        userId: TEST_USER_ID,
        planId: "creator",
        expectedAmountSats: 60000,
        billingCadence: "monthly",
        accessDurationMonths: 6,
        billingPaymentMethod: "lightning_one_time",
      });
      expect(result).toMatchObject({ amount: 60000, invoice: "lnbc-test" });
      expect(result).not.toHaveProperty("amountUsd");
    });

    it("does not accept a wallet connection in place of explicit renewal approval", async () => {
      const result = await handlePlansAction(
        createFormData({
          intent: "select_plan",
          planId: "creator",
          paymentMode: "auto_renew",
          nwcString: "nostr+walletconnect://disposable",
          expectedAmountSats: "10000",
        }),
        new Request("http://localhost:3000/plans")
      );
      expect(result).toMatchObject({ success: false, status: 400 });
      expect(PaymentsData.createPlanInvoice).not.toHaveBeenCalled();
      expect(updateUserNWC).not.toHaveBeenCalled();
    });
  });

  describe("Error Handling", () => {
    it("should return error for invalid intent", async () => {
      const formData = createFormData({
        intent: "invalid_intent",
      });

      const request = new Request("http://localhost:3000/plans");
      const result = await handlePlansAction(formData, request);

      // Zod validation fails for invalid intent, returns Response with error
      expect(result).toBeInstanceOf(Response);
      const data = (await (await asRouteResponse(result)).json()) as {
        error?: string;
        success?: boolean;
      };
      expect(data).toHaveProperty("error");
    });

    it("should handle authentication errors for select_plan", async () => {
      (requireUser as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("Authentication required")
      );

      const formData = createFormData({
        intent: "select_plan",
        planId: "creator",
      });

      const request = new Request("http://localhost:3000/plans");

      const result = await handlePlansAction(formData, request);
      expect(result).toEqual({
        error: "Authentication required",
        status: 500,
      });
    });
  });
});
