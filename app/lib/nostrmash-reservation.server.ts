import { setTimeout as delay } from "node:timers/promises";

import { Pool } from "pg";

import { logWarning } from "~/lib/error-logger.server";

export function createCustodyPool(
  connectionString: string,
  role: "creator" | "user" | "financial"
) {
  const pool = new Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 1000,
    statement_timeout: 2000,
    query_timeout: 2250,
  });
  // pg emits errors on idle pooled connections when the tunnel drops.
  // The pool retires that connection and the next request can reconnect.
  pool.on("error", () =>
    logWarning("An idle NostrMash custody connection closed", { role })
  );
  return pool;
}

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
