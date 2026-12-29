import { timingSafeEqual } from "node:crypto";

/**
 * Constant-time comparison for shared secrets.
 * A missing, empty, or different-length value never matches.
 */
export function secretsMatch(
  provided: string | undefined,
  expected: string | undefined
): boolean {
  const left = Buffer.from(provided?.trim() ?? "");
  const right = Buffer.from(expected?.trim() ?? "");
  if (left.length === 0 || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
