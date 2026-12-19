import type { AnalyticsContentCheckpoint } from "@prisma/client";
import { z } from "zod";

import { prisma } from "~/lib/prisma.server";

import type { Milestone } from "../milestones";

import { protectCreatorHistorySources } from "./checkpoint-custody.server";
import { lockAnalyticsHistory } from "./history-lock.server";

export const checkpointCounts = z.object({
  replies: z.int().nonnegative(),
  reactions: z.int().nonnegative(),
  reposts: z.int().nonnegative(),
  zaps: z.int().nonnegative(),
  sats: z.int().nonnegative(),
});

export async function saveContentCheckpoints(
  userId: string,
  pubkey: string,
  measurements: Milestone[]
) {
  const unique = new Map<string, Milestone>();
  for (const point of measurements) {
    const capturedAt = Date.parse(point.captured_at);
    if (!(point.created_at * 1000 + point.hours * 3600_000 <= capturedAt))
      continue;
    const identity = `${point.id}/${point.hours}`;
    const earlier = unique.get(identity);
    if (
      !earlier ||
      (point.covered && !earlier.covered) ||
      (point.covered === earlier.covered &&
        capturedAt > Date.parse(earlier.captured_at))
    ) {
      unique.set(identity, point);
    }
  }
  if (!unique.size) return;
  await prisma.$transaction(async (tx) => {
    const account = await lockAnalyticsHistory(tx, userId);
    if (!account) return;
    const floor = Number(account.analyticsHistoryClearedAt);
    const points = [...unique.values()]
      .filter((point) => point.created_at * 1000 >= floor)
      .map((point) => ({
        eventId: point.id,
        hours: point.hours,
        format: point.format,
        publishedAt: new Date(point.created_at * 1000).toISOString(),
        capturedAt: point.captured_at,
        correctedAt: point.corrected_at ?? null,
        covered: point.covered,
        counts: checkpointCounts.parse(point),
      }));
    // Lock against a user clearing the archive. Check each observation's
    // publication time so a fresh API read cannot restore pre-reset history.
    if (!points.length) return;
    await protectCreatorHistorySources(
      tx,
      points
        .filter((point) => point.format !== "article")
        .map((point) => point.eventId)
    );
    await tx.$executeRaw`
      WITH incoming AS (
        SELECT * FROM jsonb_to_recordset(${JSON.stringify(points)}::jsonb) AS p(
          "eventId" text, hours int, format text, "publishedAt" timestamptz,
          "capturedAt" timestamptz, "correctedAt" timestamptz, covered bool, counts jsonb
        )
      ), previous AS (
        SELECT a.* FROM "AnalyticsContentCheckpoint" a
        JOIN incoming p ON p."eventId" = a."eventId" AND p.hours = a.hours
        WHERE a."userId" = ${userId} AND a."pubkey" = ${pubkey}
      ), saved AS (
        INSERT INTO "AnalyticsContentCheckpoint" (
          "userId", "pubkey", "eventId", "hours", "format", "publishedAt",
          "capturedAt", "correctedAt", "covered", "counts"
        )
        SELECT ${userId}, ${pubkey}, p."eventId", p.hours, p.format,
          p."publishedAt" AT TIME ZONE 'UTC', p."capturedAt" AT TIME ZONE 'UTC',
          p."correctedAt" AT TIME ZONE 'UTC', p.covered, p.counts
        FROM incoming p
        ON CONFLICT ("userId", "pubkey", "eventId", "hours") DO UPDATE SET
          "capturedAt" = EXCLUDED."capturedAt",
          "correctedAt" = GREATEST(
            "AnalyticsContentCheckpoint"."correctedAt",
            EXCLUDED."correctedAt",
            CASE WHEN "AnalyticsContentCheckpoint".counts <> EXCLUDED.counts
              THEN COALESCE(EXCLUDED."correctedAt", EXCLUDED."capturedAt") END
          ),
          covered = EXCLUDED.covered,
          counts = EXCLUDED.counts
        WHERE "AnalyticsContentCheckpoint"."capturedAt" < EXCLUDED."capturedAt"
          AND (NOT "AnalyticsContentCheckpoint".covered OR EXCLUDED.covered)
        RETURNING *
      )
      INSERT INTO "AnalyticsHistoryCorrection" (
        "userId", "pubkey", "kind", "startAt", "eventId", "hours", "recordedAt", "previous", "revised"
      )
      SELECT n."userId", n.pubkey, 'checkpoint', n."publishedAt", n."eventId", n.hours, n."capturedAt",
        o.counts || jsonb_build_object('covered', o.covered, 'capturedAt', o."capturedAt"),
        n.counts || jsonb_build_object('covered', n.covered, 'capturedAt', n."capturedAt")
      FROM saved n JOIN previous o USING ("eventId", hours)
      WHERE n.counts IS DISTINCT FROM o.counts
    `;
  });
}

export async function loadContentCheckpoints(
  userId: string,
  pubkey: string,
  selected: { nostrEventId: string; eventCreatedAt: Date | null; kind: number }
): Promise<Milestone[]> {
  const { nostrEventId: eventId, eventCreatedAt, kind } = selected;
  const rows = await prisma.analyticsContentCheckpoint.findMany({
    where: {
      userId,
      pubkey,
      OR: [
        { eventId },
        ...(eventCreatedAt && kind === 1
          ? [
              {
                format: { not: "article" },
                publishedAt: {
                  gte: new Date(+eventCreatedAt - 90 * 86_400_000),
                  lt: eventCreatedAt,
                },
              },
            ]
          : []),
      ],
    },
    orderBy: [{ publishedAt: "desc" }, { eventId: "asc" }, { hours: "asc" }],
    take: 303,
  });
  return readMilestones(rows);
}

export async function loadFollowUpCheckpoints(
  userId: string,
  pubkey: string,
  eventIds: string[]
) {
  if (!eventIds.length) return [];
  return readMilestones(
    await prisma.analyticsContentCheckpoint.findMany({
      where: { userId, pubkey, eventId: { in: eventIds } },
    })
  );
}

function readMilestones(rows: AnalyticsContentCheckpoint[]): Milestone[] {
  return rows.flatMap((row) => {
    const counts = checkpointCounts.safeParse(row.counts).data;
    if (!counts || (row.hours !== 1 && row.hours !== 24 && row.hours !== 168))
      return [];
    return [
      {
        ...counts,
        id: row.eventId,
        hours: row.hours,
        format: row.format,
        covered: row.covered,
        created_at: +row.publishedAt / 1000,
        captured_at: row.capturedAt.toISOString(),
        ...(row.correctedAt
          ? { corrected_at: row.correctedAt.toISOString() }
          : {}),
      },
    ];
  });
}

export function mergeContentCheckpoints(saved: Milestone[], live: Milestone[]) {
  const byAge = new Map(
    saved.map((point) => [`${point.id}/${point.hours}`, point])
  );
  for (const point of live) {
    const key = `${point.id}/${point.hours}`;
    const previous = byAge.get(key);
    if (
      !previous ||
      (point.covered && !previous.covered) ||
      (point.covered === previous.covered &&
        Date.parse(point.captured_at) >= Date.parse(previous.captured_at))
    ) {
      byAge.set(key, point);
    }
  }
  return [...byAge.values()];
}
