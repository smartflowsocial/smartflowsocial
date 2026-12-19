import { createHash } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";

import { configuredUserReferenceCustody } from "~/lib/nostrmash-user-custody.server";

type ReferenceTransaction = Pick<
  Prisma.TransactionClient,
  "$executeRaw" | "$queryRaw"
>;

export function postReferenceCustodyEnabled() {
  return process.env["NOSTRMASH_SCHEDULED_REFERENCE_CUSTODY"] === "true";
}

function referenceKey(id: string) {
  return createHash("sha256")
    .update("smartflowsocial/scheduled-post-source/v1\0")
    .update(id)
    .digest();
}

async function lockPostReferences(tx: ReferenceTransaction, ids: string[]) {
  await tx.$executeRaw`SET LOCAL lock_timeout='500ms'`;
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(source_lock) FROM (
      SELECT DISTINCT hashtextextended(id, 42631971) AS source_lock
      FROM unnest(${ids}::text[]) AS sources(id) ORDER BY source_lock
    ) AS ordered_source_locks
  `;
}

// The source lock covers local persistence and the remote exact reservation.
// A producer abort may leave a finite orphan that only a later exact recheck releases.
export async function protectPostReferences(
  tx: ReferenceTransaction,
  ...sources: Array<string | null | undefined>
) {
  if (!postReferenceCustodyEnabled()) return;
  const ids = [
    ...new Set(sources.filter((id): id is string => Boolean(id))),
  ].sort();
  if (!ids.length) return;
  const custody = configuredUserReferenceCustody();
  if (
    !custody ||
    ids.length > 2 ||
    ids.some((id) => !/^[a-f0-9]{64}$/.test(id))
  ) {
    throw new Error(
      "Scheduled source custody requires the dedicated user-reference login and exact event IDs"
    );
  }
  await lockPostReferences(tx, ids);
  const held = await custody.pool.query<{ receipt: string | null }>(
    `SELECT lifecycle_expiry.reserve_producer_reference($1,$2,h.key,h.event_id)::text AS receipt
     FROM unnest($3::bytea[],$4::text[]) AS h(key,event_id)`,
    [custody.generation, custody.digest, ids.map(referenceKey), ids]
  );
  if (
    held.rows.length !== ids.length ||
    held.rows.some((row) => !row.receipt)
  ) {
    throw new Error("Scheduled source custody reservation was refused");
  }
}

export async function reconcilePostReferences(
  db: PrismaClient,
  after = "0",
  limit = 16
) {
  const custody = configuredUserReferenceCustody();
  if (
    !postReferenceCustodyEnabled() ||
    !custody ||
    !/^\d{1,19}$/.test(after) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 32
  ) {
    throw new Error(
      "Scheduled source reconciliation requires a configured producer and a bounded receipt page"
    );
  }
  type Receipt = { receipt: string; event_id: string; reference_key: Buffer };
  const { rows } = await custody.pool.query<Receipt>(
    "SELECT receipt::text, event_id, reference_key FROM lifecycle_expiry.producer_reference_page($1,$2)",
    [after, limit]
  );
  let released = 0;
  for (const row of rows) {
    const key = referenceKey(row.event_id);
    if (!row.reference_key.equals(key)) continue;
    const removed = await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout='1000ms'`;
        await lockPostReferences(tx, [row.event_id]);
        const [source] = await tx.$queryRaw<Array<{ retained: boolean }>>`
        SELECT EXISTS (SELECT FROM "Post" p
          WHERE (p."replyToEventId"=${row.event_id} OR p."expectedParentEventId"=${row.event_id})
            AND NOT (p."currentState"='CANCELLED' AND p."publishedAt" IS NULL AND p."nostrEventId" IS NULL
              AND (p."signedEvent" IS NULL OR p."signedEvent"='null'::jsonb))) AS retained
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
