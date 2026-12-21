import { setTimeout as delay } from "node:timers/promises";

// The lifecycle authority takes its policy row NOWAIT. Retry only a known
// lock refusal from the idempotent remote statement. Never replay a business
// transaction, a release, a timeout or an ambiguous connection failure.
export async function reserveWithLockRetry<T>(
  reserve: () => Promise<T>
): Promise<T> {
  const started = performance.now();
  for (let attempt = 0; ; attempt++) {
    try {
      return await reserve();
    } catch (error) {
      if (
        attempt >= 3 ||
        performance.now() - started > 600 ||
        !error ||
        typeof error !== "object" ||
        !("code" in error) ||
        error.code !== "55P03"
      )
        throw error;
      await delay(35 * (1 << attempt));
    }
  }
}
