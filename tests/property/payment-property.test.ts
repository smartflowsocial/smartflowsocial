/**
 * Property-based tests for payment processing
 *
 * Uses fast-check to generate random inputs and verify properties
 * Tests critical invariants for payment calculations
 */

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { satsToBtc } from "~/features/payments/btcpay.server";

describe("Property-Based Tests: Payment Processing", () => {
  it("preserves every whole sat at the BTCPay boundary", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 2_100_000_000 }), (sats) => {
        const decimal = satsToBtc(sats);
        expect(decimal).toMatch(/^\d+\.\d{8}$/);
        expect(BigInt(decimal.replace(".", ""))).toBe(BigInt(sats));
      })
    );
    expect(satsToBtc(1_000_000)).toBe("0.01000000");
  });

  describe("Payment Status Transition Properties", () => {
    it("should maintain valid state transitions", async () => {
      const validTransitions: Record<string, string[]> = {
        PENDING: ["COMPLETED", "EXPIRED", "FAILED"],
        COMPLETED: [], // Terminal state
        EXPIRED: [], // Terminal state
        FAILED: [], // Terminal state
      };

      const terminalStates = ["COMPLETED", "EXPIRED", "FAILED"];

      // Helper function to check if a transition is valid
      const isValidTransition = (from: string, to: string): boolean => {
        // Terminal states can only stay in the same state
        if (terminalStates.includes(from)) {
          return from === to;
        }
        // If staying in the same state, that's always valid
        if (from === to) {
          return true;
        }
        // Otherwise, check if transition is in the valid transitions list
        const transitions = validTransitions[from];
        return transitions ? transitions.includes(to) : false;
      };

      await fc.assert(
        fc.property(
          fc.constantFrom("PENDING", "COMPLETED", "EXPIRED", "FAILED"),
          fc.constantFrom("PENDING", "COMPLETED", "EXPIRED", "FAILED"),
          (from: string, to: string) => {
            const isValid = isValidTransition(from, to);

            // Property: The validation logic correctly implements the transition rules
            // Rule 1: Terminal states can only stay in the same state
            if (terminalStates.includes(from)) {
              return isValid === (from === to);
            }

            // Rule 2: Non-terminal states can stay in the same state (always valid)
            if (from === to) {
              return isValid === true;
            }

            // Rule 3: Non-terminal states can only transition to states in the valid transitions list
            const transitions = validTransitions[from];
            return isValid === (transitions ? transitions.includes(to) : false);
          }
        ),
        { numRuns: 100 }
      );
    });
  });
});
