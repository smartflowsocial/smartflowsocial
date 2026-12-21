import { createHash } from "node:crypto";

import type { Contest, Giveaway, Prisma } from "@prisma/client";
import { verifyEvent } from "nostr-tools";
import { Pool } from "pg";
import { z } from "zod";

import { reserveWithLockRetry } from "~/lib/nostrmash-reservation.server";
import type { prisma } from "~/lib/prisma.server";
import { signedEventSchema } from "~/lib/validation/schemas/nostr-events.schemas";

type FinancialTransaction = Parameters<
  Parameters<typeof prisma.$transaction>[0]
>[0];

const exactID = /^[a-f0-9]{64}$/;
let pool: Pool | undefined;

export function financialCustody() {
  const {
    NOSTRMASH_FINANCIAL_CUSTODY_DATABASE_URL: connectionString,
    NOSTRMASH_FINANCIAL_CUSTODY_GENERATION: generation,
    NOSTRMASH_FINANCIAL_CUSTODY_DIGEST: digest,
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
      "Financial custody requires a restricted producer login and exact lifecycle generation"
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

const winners = z
  .array(
    z.object({
      qualifyingActions: z
        .array(
          z.object({
            kind: z.number().int().nonnegative(),
            eventId: z.string().regex(exactID),
          })
        )
        .max(512),
    })
  )
  .max(512);

export function qualifyingNotes(snapshot: unknown) {
  return winners
    .parse(snapshot)
    .flatMap((winner) =>
      winner.qualifyingActions.filter((a) => a.kind === 1).map((a) => a.eventId)
    );
}

export function exactPostSource(
  postId: string,
  post: { nostrEventId: string | null; signedEvent: unknown } | null
) {
  if (!post) return z.string().regex(exactID).parse(postId);
  if (post.signedEvent != null) {
    const event = signedEventSchema.parse(post.signedEvent);
    if (
      event.kind !== 1 ||
      !verifyEvent(event) ||
      (post.nostrEventId && event.id !== post.nostrEventId)
    ) {
      throw new Error("Unverified giveaway source");
    }
    return event.id;
  }
  return z.string().regex(exactID).parse(post.nostrEventId);
}

// Commit the exact remote holds before the business lock commits. A failed
// business transaction leaves a deterministic, reconcilable hold. Payout
// settlement by itself never authorizes release.
export async function protectFinancialNotes(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  custody: NonNullable<ReturnType<typeof financialCustody>>,
  sources: string[]
) {
  const ids = [...new Set(sources)].sort();
  if (!ids.length) return;
  if (ids.length > 512 || ids.some((id) => !exactID.test(id))) {
    throw new Error("Invalid financial source page");
  }
  await tx.$executeRaw`SET LOCAL lock_timeout='500ms'`;
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(source_lock) FROM (
      SELECT DISTINCT hashtextextended(id,47261033) AS source_lock
      FROM unnest(${ids}::text[]) AS sources(id) ORDER BY source_lock
    ) AS ordered_source_locks
  `;
  const keys = ids.map((id) =>
    createHash("sha256")
      .update("smartflowsocial/financial-source/v1\0")
      .update(id)
      .digest()
  );
  const held = await reserveWithLockRetry(() =>
    custody.pool.query<{ receipt: string | null }>(
      `SELECT lifecycle_expiry.reserve_producer_reference($1,$2,h.key,h.event_id)::text AS receipt
     FROM unnest($3::bytea[],$4::text[]) AS h(key,event_id)`,
      [custody.generation, custody.digest, keys, ids]
    )
  );
  if (
    held.rows.length !== ids.length ||
    held.rows.some((row) => !row.receipt)
  ) {
    throw new Error("Financial source reservation was refused");
  }
}

export async function protectContestObligation(
  tx: Pick<FinancialTransaction, "$executeRaw" | "contestWinner">,
  custody: NonNullable<ReturnType<typeof financialCustody>>,
  id: string,
  row: Contest
) {
  const winners = await tx.contestWinner.findMany({
    where: { contestId: id, isAlternate: false, rewardSats: { gt: 0 } },
    select: { entry: { select: { entryEventId: true } } },
    take: 513,
  });
  if (winners.length > 512 || !winners.length)
    throw new Error("Unverified contest winners");
  const ids = winners.map((w) => w.entry.entryEventId);
  if (!row.sourceNoteId) throw new Error("Missing contest source");
  ids.push(row.sourceNoteId);
  await protectFinancialNotes(tx, custody, ids);
}

// A fee can be requested before lock. Fence the exact preview used by
// this quote and reserve before the first wallet request. Do not rely on
// the mutable campaign row to reconstruct a previously paid snapshot.
export async function protectContestQuote(
  tx: FinancialTransaction,
  row: Contest
) {
  const custody = financialCustody();
  if (!custody) return;
  const exact = await tx.$queryRaw<Array<{ current: boolean }>>`
     SELECT true AS current FROM "Contest" WHERE id=${row.id} AND "userId"=${row.userId}
       AND status='ENDED_REVIEW' AND "updatedAt"=${row.updatedAt}
       FOR UPDATE NOWAIT
  `;
  if (exact.length !== 1 || !exact[0]?.current)
    throw new Error("Stale contest preview");
  await protectContestObligation(tx, custody, row.id, row);
}

export async function protectGiveawayObligation(
  tx: Pick<FinancialTransaction, "$executeRaw" | "post">,
  custody: NonNullable<ReturnType<typeof financialCustody>>,
  row: Giveaway
) {
  const ids = qualifyingNotes(row.winnerSnapshot);
  if (row.scopeType === "SINGLE_POST") {
    const ref = row.scopeReference;
    const postId =
      ref && typeof ref === "object" && !Array.isArray(ref) && ref["postId"];
    if (typeof postId !== "string" || !postId)
      throw new Error("Missing giveaway source");
    const post = await tx.post.findFirst({
      where: { id: postId, userId: row.userId },
      select: { nostrEventId: true, signedEvent: true },
    });
    ids.push(exactPostSource(postId, post));
  }
  await protectFinancialNotes(tx, custody, ids);
}

// A fee can be requested before lock. Fence the exact preview used by
// this quote and reserve before the first wallet request. Do not rely on
// the mutable campaign row to reconstruct a previously paid snapshot.
export async function protectGiveawayQuote(
  tx: FinancialTransaction,
  row: Giveaway
) {
  const custody = financialCustody();
  if (!custody) return;
  const exact = await tx.$queryRaw<Array<{ current: boolean }>>`
     SELECT true AS current FROM "Giveaway" WHERE id=${row.id} AND "userId"=${row.userId}
       AND status='PREVIEWED' AND "updatedAt"=${row.updatedAt}
       FOR UPDATE NOWAIT
  `;
  if (exact.length !== 1 || !exact[0]?.current)
    throw new Error("Stale giveaway preview");
  await protectGiveawayObligation(tx, custody, row);
}
