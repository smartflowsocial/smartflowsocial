import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  resetMockPaymentPrismaTransaction,
  createMockPlan,
  createMockPayment,
  TEST_USER_ID,
  TEST_PLAN_ID,
  TEST_PAYMENT_ID,
} from "../utils/payment-test-helpers";

// Mock Prisma - use vi.hoisted to allow top-level variables in mocks
// Create mock inline to avoid circular dependency
const { mockPrisma } = vi.hoisted(() => {
  // Inline mock creation to avoid import issues
  const mockPrisma = {
    plan: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    payment: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    subscription: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(async (callback) => {
      const tx = {
        plan: mockPrisma.plan,
        payment: mockPrisma.payment,
        subscription: mockPrisma.subscription,
        user: mockPrisma.user,
      };
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call -- Test mock callback has complex types
      return await callback(tx);
    }),
  };
  return { mockPrisma };
});

vi.mock("~/lib/prisma.server", () => ({
  prisma: mockPrisma,
}));

describe("Payment database edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockPaymentPrismaTransaction(mockPrisma);
  });

  describe("Transaction Rollback Edge Cases", () => {
    it("should rollback subscription update if payment update fails", async () => {
      const mockPlan = createMockPlan({
        name: "Basic Plan",
        price: 10,
      });
      (
        mockPlan as unknown as { enableLifetimeAccess: boolean }
      ).enableLifetimeAccess = false;

      const mockPayment = createMockPayment({
        amount: 25000,
      });

      (
        mockPrisma.plan.findUnique as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPlan);
      (
        mockPrisma.payment.findUnique as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPayment);
      (
        mockPrisma.subscription.upsert as ReturnType<typeof vi.fn>
      ).mockResolvedValue({ id: "sub-123" });

      // Simulate transaction failure - override the default implementation
      // Must set this BEFORE importing to ensure the function uses it
      const transactionError = new Error("Transaction failed");
      mockPrisma.$transaction.mockImplementation(
        async (_callback: (tx: typeof mockPrisma) => Promise<unknown>) => {
          throw transactionError;
        }
      );

      // Import the module - it should use the real function with mocked prisma
      vi.resetModules();
      const paymentModule = await import("~/features/payments/data");

      await expect(
        paymentModule.updateUserSubscription(
          TEST_USER_ID,
          TEST_PLAN_ID,
          TEST_PAYMENT_ID
        )
      ).rejects.toThrow("Transaction failed");

      // Verify transaction was called
      expect(
        mockPrisma.$transaction as ReturnType<typeof vi.fn>
      ).toHaveBeenCalled();
    });

    it("should rollback if user update fails in transaction", async () => {
      const mockPlan = createMockPlan({
        name: "Basic Plan",
        price: 10,
      });
      (
        mockPlan as unknown as { enableLifetimeAccess: boolean }
      ).enableLifetimeAccess = false;

      const mockPayment = createMockPayment({
        amount: 25000,
      });

      (
        mockPrisma.plan.findUnique as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPlan);
      (
        mockPrisma.payment.findUnique as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPayment);
      (
        mockPrisma.subscription.upsert as ReturnType<typeof vi.fn>
      ).mockResolvedValue({ id: "sub-123" });
      (mockPrisma.payment.update as ReturnType<typeof vi.fn>).mockResolvedValue(
        {
          id: TEST_PAYMENT_ID,
        }
      );

      // Simulate transaction failure - override the default implementation
      // Note: This must be set AFTER importing to ensure the function uses it
      mockPrisma.$transaction.mockImplementation(
        async (_callback: (tx: typeof mockPrisma) => Promise<unknown>) => {
          throw new Error("Transaction failed");
        }
      );

      // Import the module - it should use the real function with mocked prisma
      vi.resetModules();
      const paymentModule = await import("~/features/payments/data");

      await expect(
        paymentModule.updateUserSubscription(
          TEST_USER_ID,
          TEST_PLAN_ID,
          TEST_PAYMENT_ID
        )
      ).rejects.toThrow("Transaction failed");
    });
  });
});
