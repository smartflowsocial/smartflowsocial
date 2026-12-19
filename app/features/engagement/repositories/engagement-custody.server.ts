import { createHash } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";
import { Pool } from "pg";

type SourceConnection = Pick<
  Prisma.TransactionClient,
  "$executeRaw" | "engagementItemState" | "engagementLinkedAction"
>;

const exactID = /^[a-f0-9]{64}$/;
let receiptPool: Pool | undefined;

function protectionKey(eventId: string): Buffer {
  if (!exactID.test(eventId))
    throw new Error("Engagement custody requires an exact event ID");
  return createHash("sha256")
    .update("smartflowsocial/engagement-source/v1\0")
    .update(eventId)
    .digest();
}

function configuredCustody() {
  const {
    NOSTRMASH_USER_CUSTODY_DATABASE_URL: connectionString,
    NOSTRMASH_USER_CUSTODY_GENERATION: generation,
    NOSTRMASH_USER_CUSTODY_DIGEST: digest,
  } = process.env;
  if (!connectionString && !generation && !digest) return null;
  if (
    !connectionString ||
    !generation ||
    !/^[1-9][0-9]{0,15}$/.test(generation) ||
    !digest ||
    !exactID.test(digest)
  ) {
    throw new Error(
      "Engagement custody requires a restricted producer login and exact lifecycle generation",
    );
  }
  receiptPool ??= new Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 1000,
    query_timeout: 2250,
  });
  return { pool: receiptPool, generation, digest };
}

async function lockEngagementSource(
  tx: SourceConnection,
  eventId: string,
): Promise<void> {
  await tx.$executeRaw`SET LOCAL lock_timeout='500ms'`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${eventId}, 68234119))`;
}

// Holding the source lock across the remote reservation and local transaction
// prevents a release from observing an in-flight source as absent. If the
// local write fails after the remote commit, the extra hold is reconciled
// using its exact receipt and the same lock.
export async function writeEngagementWithCustody<T>(
  db: PrismaClient,
  eventId: string,
  write: (tx: SourceConnection) => Promise<T>,
): Promise<T> {
  const custody = configuredCustody();
  if (!custody) return write(db);
  const key = protectionKey(eventId);
  return db.$transaction(
    async (tx) => {
      await lockEngagementSource(tx, eventId);
      const result = await custody.pool.query<{ receipt: string | null }>(
        "SELECT lifecycle_expiry.reserve_producer_reference($1,$2,$3,$4)::text AS receipt",
        [custody.generation, custody.digest, key, eventId],
      );
      if (!result.rows[0]?.receipt)
        throw new Error("Engagement custody was refused");
      return write(tx);
    },
    { maxWait: 1000, timeout: 5000 },
  );
}

// Scan only a finite producer-owned slice. A delayed acknowledged release
// cannot retire a protection after another transaction has committed a new
// engagement source. Receipt keys of other user-reference writers are ignored.
export async function reconcileEngagementCustody(
  db: PrismaClient,
  after = "0",
  limit = 32,
): Promise<{
  next: string;
  scanned: number;
  released: number;
}> {
  const custody = configuredCustody();
  if (
    !custody ||
    !/^\d{1,19}$/.test(after) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 32
  ) {
    throw new Error(
      "Engagement reconciliation requires a configured producer and a bounded receipt page",
    );
  }
  type Receipt = { receipt: string; event_id: string; reference_key: Buffer };
  const { rows } = await custody.pool.query<Receipt>(
    "SELECT receipt::text, event_id, reference_key FROM lifecycle_expiry.producer_reference_page($1,$2)",
    [after, limit],
  );
  let released = 0;
  for (const row of rows) {
    const key = protectionKey(row.event_id);
    if (!row.reference_key.equals(key)) continue;
    const removed = await db.$transaction(
      async (tx) => {
        await lockEngagementSource(tx, row.event_id);
        const source = await tx.engagementItemState.findFirst({
          where: { eventId: row.event_id },
          select: { id: true },
        });
        if (source) return false;
        const result = await custody.pool.query<{ released: boolean }>(
          "SELECT lifecycle_expiry.release_producer_reference($1,$2,$3,$4) AS released",
          [custody.generation, custody.digest, row.receipt, key],
        );
        return result.rows[0]?.released === true;
      },
      { maxWait: 1000, timeout: 5000 },
    );
    if (removed) released++;
  }
  return {
    next: rows.at(-1)?.receipt ?? after,
    scanned: rows.length,
    released,
  };
}
