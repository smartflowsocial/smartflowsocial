import { createHash } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";
import { Pool } from "pg";

import { reserveWithLockRetry } from "~/lib/nostrmash-reservation.server";

const eventID = /^[a-f0-9]{64}$/;
let pool: Pool | undefined;

function connection() {
  const {
    NOSTRMASH_CREATOR_CUSTODY_DATABASE_URL: connectionString,
    NOSTRMASH_CREATOR_CUSTODY_GENERATION: generation,
    NOSTRMASH_CREATOR_CUSTODY_DIGEST: digest,
  } = process.env;
  if (!connectionString && !generation && !digest) return null;
  if (
    !connectionString ||
    !generation ||
    !/^[1-9][0-9]{0,15}$/.test(generation) ||
    !digest ||
    !eventID.test(digest)
  ) {
    throw new Error(
      "Checkpoint custody requires the dedicated creator login and exact lifecycle generation"
    );
  }
  pool ??= new Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 1000,
    query_timeout: 2250,
  });
  return { pool, generation, digest };
}

export function creatorHistoryCustodyEnabled() {
  return connection() !== null;
}

function receiptKey(id: string) {
  return createHash("sha256")
    .update("smartflowsocial/analytics-checkpoint-source/v1\0")
    .update(id)
    .digest();
}

type HistoryConnection = Pick<
  Prisma.TransactionClient,
  "$executeRaw" | "$queryRaw"
>;

async function lockSources(tx: HistoryConnection, ids: string[]) {
  await tx.$executeRaw`SET LOCAL lock_timeout='500ms'`;
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(source_lock) FROM (
      SELECT DISTINCT hashtextextended(id, 47261031) AS source_lock
      FROM unnest(${ids}::text[]) AS sources(id) ORDER BY source_lock
    ) AS ordered_source_locks
  `;
}

// Protect each note before its creator history reference can commit,
// including sources outside local trusted intake. A rolled-back save can
// leave an exact, reconcilable receipt.
export async function protectCreatorHistorySources(
  tx: HistoryConnection,
  sources: string[]
) {
  const custody = connection();
  if (!custody || !sources.length) return;
  const ids = [...new Set(sources)].sort();
  if (ids.length > 303 || ids.some((id) => !eventID.test(id))) {
    throw new Error(
      "Checkpoint custody requires a bounded page of exact note IDs"
    );
  }
  await lockSources(tx, ids);
  const held = await reserveWithLockRetry(() =>
    custody.pool.query<{ receipt: string | null }>(
      `SELECT lifecycle_expiry.reserve_producer_reference($1,$2,h.key,h.event_id)::text AS receipt
     FROM unnest($3::bytea[],$4::text[]) AS h(key,event_id)`,
      [custody.generation, custody.digest, ids.map((id) => receiptKey(id)), ids]
    )
  );
  if (
    held.rows.length !== ids.length ||
    held.rows.some((row) => !row.receipt)
  ) {
    throw new Error("Checkpoint custody reservation was refused");
  }
}

// A clear-history deletion, account deletion or failed producer commit may
// leave a receipt. Recheck its creator history references under the writer lock.
// The shared creator scope can also hold unrelated receipts, which this
// reconciliation never releases.
export async function reconcileCheckpointCustody(
  db: PrismaClient,
  after = "0",
  limit = 16
) {
  const custody = connection();
  if (
    !custody ||
    !/^\d{1,19}$/.test(after) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 32
  ) {
    throw new Error(
      "Checkpoint reconciliation requires a configured creator and bounded receipt page"
    );
  }
  interface Receipt {
    receipt: string;
    event_id: string;
    reference_key: Buffer;
  }
  const { rows } = await custody.pool.query<Receipt>(
    "SELECT receipt::text, event_id, reference_key FROM lifecycle_expiry.producer_reference_page($1,$2)",
    [after, limit]
  );
  let released = 0;
  for (const row of rows) {
    const key = receiptKey(row.event_id);
    if (!row.reference_key.equals(key)) continue;
    const removed = await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout='1000ms'`;
        await lockSources(tx, [row.event_id]);
        const [source] = await tx.$queryRaw<Array<{ retained: boolean }>>`
        SELECT EXISTS (SELECT FROM "AnalyticsContentCheckpoint" WHERE "eventId"=${row.event_id})
            OR EXISTS (SELECT FROM "AnalyticsHistoryCorrection" WHERE "eventId"=${row.event_id} AND kind='checkpoint')
            OR EXISTS (SELECT FROM "AnalyticsQueuePublication" WHERE "eventId"=${row.event_id} AND kind=1)
            OR EXISTS (SELECT FROM "AnalyticsOpportunityObservation" WHERE "sourceEventId"=${row.event_id})
            OR EXISTS (SELECT FROM "AnalyticsFollowUp" WHERE "sourceEventId"=${row.event_id}) AS retained
      `;
        if (!source || source.retained) return false;
        const result = await custody.pool.query<{ released: boolean }>(
          "SELECT lifecycle_expiry.release_producer_reference($1,$2,$3,$4) AS released",
          [custody.generation, custody.digest, row.receipt, key]
        );
        return result.rows[0]?.released === true;
      },
      { maxWait: 1000, timeout: 5000 }
    );
    if (removed) released++;
  }
  return {
    next: rows[rows.length - 1]?.receipt ?? after,
    scanned: rows.length,
    released,
  };
}
