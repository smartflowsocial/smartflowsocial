import { describe, expect, it } from "vitest";

import {
  parsePlanSelection,
  planReviewPath,
} from "~/features/payments/checkout/plan-selection";

describe("hosted pricing handoff", () => {
  it.each(["monthly", "3-months", "6-months", "yearly"])(
    "preserves Creator %s through sign-in and review",
    (cadence) => {
      const offer = parsePlanSelection(
        new URLSearchParams({ plan: "creator", cadence })
      );
      expect(offer).toEqual({ planId: "creator", cadence });
      expect(offer && planReviewPath(offer, "/")).toBe(
        `/?plan=creator&cadence=${cadence}`
      );
      expect(offer && planReviewPath(offer)).toBe(
        `/plans?plan=creator&cadence=${cadence}`
      );
    }
  );

  it("uses a single one-time Founder identifier", () => {
    expect(
      parsePlanSelection(new URLSearchParams("plan=founder&cadence=once"))
    ).toEqual({ planId: "founder", cadence: "once" });
  });

  it.each([
    "plan=creator",
    "plan=teams&cadence=yearly",
    "plan=founder&cadence=yearly",
    "plan=creator&cadence=monthly&cadence=yearly",
    "plan=pro&plan=starter&cadence=monthly",
    "plan=https://other.example&cadence=monthly",
    "plan=creator&cadence=once",
  ])("rejects unsupported or ambiguous selection %s", (query) =>
    expect(parsePlanSelection(new URLSearchParams(query))).toBeNull()
  );
});
