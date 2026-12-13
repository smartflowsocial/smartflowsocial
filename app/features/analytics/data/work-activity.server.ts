import { createHash } from "node:crypto";

import { Temporal } from "@js-temporal/polyfill";

import { prisma } from "~/lib/prisma.server";

import { analyticsRange } from "../analytics-range.server";
import type { WorkActivityDay } from "../work-activity";

interface WorkActivityScope {
  userId: string;
  pubkey: string;
}

export async function saveWorkActivityDays(
  tx: Pick<typeof prisma, "$queryRaw" | "analyticsWorkActivity">,
  scope: WorkActivityScope,
  timezone: string,
  relays: string[],
  measuredAt: Date,
  days: WorkActivityDay[]
) {
  if (!days.length) return;
  const incoming = days.map((day) => ({
    startAt: new Date(day.start * 1000).toISOString(),
    endAt: new Date(day.end * 1000).toISOString(),
    coverage: day.coverage,
    targets: day.targets,
    digest: createHash("sha256")
      .update(
        JSON.stringify(
          day.works?.toSorted((left, right) =>
            left.id.localeCompare(right.id)
          ) ?? null
        )
      )
      .digest("hex"),
  }));
  // The caller holds the owner's history lock for the entire transaction.
  const changed = await tx.$queryRaw<Array<{ startAt: Date; endAt: Date }>>`
    INSERT INTO "AnalyticsWorkActivityDay" AS saved (
      "userId", pubkey, "startAt", "endAt", timezone, coverage, targets, relays, digest, "capturedAt"
    )
    SELECT ${scope.userId}, ${scope.pubkey}, day."startAt" AT TIME ZONE 'UTC', day."endAt" AT TIME ZONE 'UTC',
      ${timezone}, day.coverage, day.targets, ${relays}::text[], day.digest, ${measuredAt}
    FROM jsonb_to_recordset(${JSON.stringify(incoming)}::jsonb) AS day(
      "startAt" timestamptz, "endAt" timestamptz, coverage text, targets integer, digest text
    )
    ON CONFLICT ("userId", pubkey, "startAt", "endAt") DO UPDATE SET
      "correctedAt" = CASE WHEN saved.digest <> EXCLUDED.digest THEN EXCLUDED."capturedAt" ELSE saved."correctedAt" END,
      "capturedAt" = EXCLUDED."capturedAt", timezone = EXCLUDED.timezone, coverage = EXCLUDED.coverage,
      targets = EXCLUDED.targets, relays = EXCLUDED.relays, digest = EXCLUDED.digest
    WHERE saved."capturedAt" < EXCLUDED."capturedAt"
      AND (saved.coverage <> 'covered' OR EXCLUDED.coverage = 'covered')
      AND (saved.coverage = 'limited' OR EXCLUDED.coverage <> 'limited')
    RETURNING "startAt", "endAt"
  `;
  if (!changed.length) return;
  await tx.analyticsWorkActivity.deleteMany({
    where: { ...scope, OR: changed },
  });
  const updated = new Set(
    changed.map(({ startAt, endAt }) => `${+startAt / 1000}/${+endAt / 1000}`)
  );
  const works = days.flatMap((day) =>
    updated.has(`${day.start}/${day.end}`)
      ? (day.works ?? []).map((work) => ({
          ...scope,
          startAt: new Date(day.start * 1000),
          endAt: new Date(day.end * 1000),
          eventId: work.id,
          kind: work.kind,
          publishedAt: new Date(work.published_at * 1000),
          replies: BigInt(work.replies),
          reactions: BigInt(work.reactions),
          reposts: BigInt(work.reposts),
        }))
      : []
  );
  if (works.length) await tx.analyticsWorkActivity.createMany({ data: works });
}

export async function hasWorkActivityWeek(
  scope: WorkActivityScope,
  startAt: Date,
  endAt: Date
) {
  return (
    (await prisma.analyticsWorkActivityDay.count({
      where: { ...scope, startAt: { gte: startAt }, endAt: { lte: endAt } },
    })) >= 7
  );
}

export async function loadWorkActivityHistory(
  scope: WorkActivityScope,
  eventId: string,
  timezone: string | null,
  filters: { from: string; to: string },
  now: Date
) {
  const params = new URLSearchParams(
    filters.from || filters.to ? filters : undefined
  );
  let range = analyticsRange(timezone, params, now);
  const today = Temporal.Instant.fromEpochMilliseconds(+now)
    .toZonedDateTimeISO(range.timezone)
    .toPlainDate();
  const latest = today.subtract({ days: 1 });
  if (range.error || range.to > latest.toString() || !params.size) {
    range = analyticsRange(
      range.timezone,
      new URLSearchParams({
        from: today.subtract({ days: 30 }).toString(),
        to: latest.toString(),
      }),
      now
    );
  }
  const event = { ...scope, eventId };
  // A tracked event can belong to a formerly linked profile. A zero needs
  // independent confirmation that this work belongs to the active profile.
  const work =
    (await prisma.analyticsWorkActivity.findFirst({
      where: event,
      select: { publishedAt: true },
    })) ??
    (await prisma.analyticsContentCheckpoint.findFirst({
      where: event,
      select: { publishedAt: true },
    }));
  const { from, to } = range;
  const rows = work
    ? await prisma.analyticsWorkActivityDay.findMany({
        where: {
          ...scope,
          startAt: { gte: range.start },
          endAt: { lte: range.end },
        },
        select: {
          startAt: true,
          endAt: true,
          coverage: true,
          correctedAt: true,
          works: {
            where: { eventId },
            select: { replies: true, reactions: true, reposts: true },
            take: 1,
          },
        },
      })
    : [];
  const measured = new Map(
    rows.map((row) => [`${+row.startAt}/${+row.endAt}`, row])
  );
  const days = [];
  for (
    let day = Temporal.PlainDate.from(from);
    day.toString() <= to;
    day = day.add({ days: 1 })
  ) {
    const start = day.toZonedDateTime(range.timezone).epochMilliseconds;
    const end = day
      .add({ days: 1 })
      .toZonedDateTime(range.timezone).epochMilliseconds;
    if (work && +work.publishedAt >= end) continue;
    const saved = measured.get(`${start}/${end}`);
    const recorded = saved?.works[0];
    const counts = recorded
      ? {
          replies: Number(recorded.replies),
          reactions: Number(recorded.reactions),
          reposts: Number(recorded.reposts),
        }
      : saved?.coverage === "covered"
        ? { replies: 0, reactions: 0, reposts: 0 }
        : null;
    days.push({
      date: day.toString(),
      coverage: saved?.coverage ?? null,
      corrected: Boolean(saved?.correctedAt),
      counts,
    });
  }
  return {
    from,
    to,
    latest: latest.toString(),
    timezone: range.timezone,
    days,
    knownWork: Boolean(work),
  };
}

export type WorkActivityHistory = Awaited<
  ReturnType<typeof loadWorkActivityHistory>
>;
