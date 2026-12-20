import { createHash } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";
import { verifyEvent } from "nostr-tools";

import { configuredUserReferenceCustody } from "~/lib/nostrmash-user-custody.server";
import type { prisma } from "~/lib/prisma.server";
import { signedEventSchema } from "~/lib/validation/schemas/nostr-events.schemas";

type ReferenceTransaction = Pick<
  Prisma.TransactionClient,
  "$executeRaw" | "$queryRaw"
>;

type PostSourceTransaction = Parameters<
  Parameters<typeof prisma.$transaction>[0]
>[0];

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
    ids.length > 4 ||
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
    [custody.generation, custody.digest, ids.map((id) => referenceKey(id)), ids]
  );
  if (
    held.rows.length !== ids.length ||
    held.rows.some((row) => !row.receipt)
  ) {
    throw new Error("Scheduled source custody reservation was refused");
  }
}

// A scheduled in-product quote or repost is backed by the exact published
// source. Other kinds and unpublished attached parents use their own paths.
export async function protectScheduledPostSources(
  tx: PostSourceTransaction,
  source: {
    replyToEventId?: string | null;
    expectedParentEventId?: string | null;
    quoteOfPostId?: string | null;
    repostOfPostId?: string | null;
  },
  scheduled: boolean
) {
  if (!postReferenceCustodyEnabled()) return;
  const related = [source.quoteOfPostId, source.repostOfPostId].filter(
    (id): id is string => Boolean(id)
  );
  const published =
    scheduled && related.length
      ? await tx.post.findMany({
          where: { id: { in: related }, publishedAt: { not: null } },
          select: { nostrEventId: true, signedEvent: true, nostrEvent: true },
        })
      : [];
  const sources = published.flatMap((post) => {
    for (const raw of [post.signedEvent, post.nostrEvent]) {
      const event = signedEventSchema.safeParse(raw);
      if (
        event.success &&
        event.data.kind === 1 &&
        event.data.id === post.nostrEventId &&
        verifyEvent(event.data)
      ) {
        return [event.data.id];
      }
    }
    return [];
  });
  await protectPostReferences(
    tx,
    source.replyToEventId,
    source.expectedParentEventId,
    ...sources
  );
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
              AND (p."signedEvent" IS NULL OR p."signedEvent"='null'::jsonb))
          UNION ALL
          SELECT FROM "Post" source
          JOIN "Post" p ON (p."quoteOfPostId"=source.id OR p."repostOfPostId"=source.id)
          WHERE source."nostrEventId"=${row.event_id} AND source."publishedAt" IS NOT NULL
            AND (p."currentState" IN ('SCHEDULED', 'PUBLISHING', 'PUBLISHED')
              OR p."publishedAt" IS NOT NULL)
        ) AS retained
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
