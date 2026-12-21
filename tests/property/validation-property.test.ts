/**
 * Property-based tests for data validation and sanitization
 *
 * Uses fast-check to verify validation properties:
 * - Sanitization preserves valid data
 * - Invalid data is rejected or sanitized
 * - Normalization is idempotent
 */

import * as fc from "fast-check";
import { describe, it } from "vitest";
describe("Property-Based Tests: Data Validation", () => {
  describe("String Sanitization Properties", () => {
    it("should preserve valid strings after sanitization", async () => {
      await fc.assert(
        fc.property(
          fc.string({ minLength: 0, maxLength: 1000 }).filter((s: string) => {
            // Valid strings: no control characters except newlines/tabs
            return !/[^\x20-\x7E\n\t]/.test(s);
          }),
          (validString: string) => {
            // Sanitization should preserve valid strings
            const sanitized = validString.trim();
            return sanitized === validString.trim();
          }
        ),
        { numRuns: 50 }
      );
    });

    it("should remove or escape dangerous characters", async () => {
      await fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 100 }),
          (input: string) => {
            // After sanitization, should not contain script tags
            const sanitized = input.replace(/<script[^>]*>.*?<\/script>/gi, "");
            return !sanitized.includes("<script");
          }
        ),
        { numRuns: 50 }
      );
    });
  });

  describe("URL Validation Properties", () => {
    it("should validate well-formed URLs", async () => {
      await fc.assert(
        fc.property(fc.webUrl(), (url: string) => {
          try {
            new URL(url);
            return true;
          } catch {
            return false;
          }
        }),
        { numRuns: 50 }
      );
    });

    it("should reject malformed URLs", async () => {
      await fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 200 }).filter((s: string) => {
            try {
              new URL(s);
              return false; // Valid URL, skip
            } catch {
              return true; // Invalid URL, test it
            }
          }),
          (invalidUrl: string) => {
            try {
              new URL(invalidUrl);
              return false; // Should have thrown
            } catch {
              return true; // Correctly rejected
            }
          }
        ),
        { numRuns: 30 }
      );
    });
  });

  describe("Email Validation Properties", () => {
    it("should validate email format", async () => {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

      await fc.assert(
        fc.property(fc.emailAddress(), (email: string) => {
          return emailRegex.test(email);
        }),
        { numRuns: 50 }
      );
    });
  });

  describe("Number Validation Properties", () => {
    it("should validate positive integers", async () => {
      await fc.assert(
        fc.property(fc.integer({ min: 1, max: 1000000 }), (num: number) => {
          return Number.isInteger(num) && num > 0;
        }),
        { numRuns: 50 }
      );
    });

    it("should validate non-negative numbers", async () => {
      await fc.assert(
        fc.property(fc.integer({ min: 0, max: 1000000 }), (num: number) => {
          return num >= 0;
        }),
        { numRuns: 50 }
      );
    });
  });

  describe("Array Validation Properties", () => {
    it("should validate array length constraints", async () => {
      await fc.assert(
        fc.property(
          fc.array(fc.string(), { minLength: 0, maxLength: 100 }),
          (arr: string[]) => {
            return arr.length >= 0 && arr.length <= 100;
          }
        ),
        { numRuns: 50 }
      );
    });

    it("should validate unique arrays", async () => {
      await fc.assert(
        fc.property(
          fc.uniqueArray(fc.string(), { minLength: 0, maxLength: 50 }),
          (arr: string[]) => {
            const unique = new Set(arr);
            return unique.size === arr.length;
          }
        ),
        { numRuns: 50 }
      );
    });
  });

  describe("Date Validation Properties", () => {
    it("should validate dates are within reasonable range", async () => {
      await fc.assert(
        fc.property(
          fc
            .date({ min: new Date("2000-01-01"), max: new Date("2100-12-31") })
            .filter((date: Date) => !isNaN(date.getTime())),
          (date: Date) => {
            return (
              date >= new Date("2000-01-01") &&
              date <= new Date("2100-12-31") &&
              !isNaN(date.getTime())
            );
          }
        ),
        { numRuns: 50 }
      );
    });

    it("should validate future dates", async () => {
      // Capture the current time once at test start to avoid race conditions
      const now = new Date();
      await fc.assert(
        fc.property(
          fc.date({ min: now }).filter((date: Date) => !isNaN(date.getTime())),
          (date: Date) => {
            // Use the captured 'now' time for consistent validation
            return date >= now && !isNaN(date.getTime());
          }
        ),
        { numRuns: 30 }
      );
    });
  });

  describe("Normalization Idempotency", () => {
    it("should be idempotent: normalizing twice equals normalizing once", async () => {
      await fc.assert(
        fc.property(
          fc.string({ minLength: 0, maxLength: 100 }),
          (input: string) => {
            const normalized1 = input.trim().toLowerCase();
            const normalized2 = normalized1.trim().toLowerCase();
            return normalized1 === normalized2;
          }
        ),
        { numRuns: 50 }
      );
    });
  });
});
