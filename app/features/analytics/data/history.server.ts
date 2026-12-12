import { z } from "zod";

import { prisma } from "~/lib/prisma.server";

const categories = z.enum(["weekly", "audience", "content"]);
const position = z.tuple([
  z.iso.datetime({ offset: true }),
  z.string().max(64),
  z.int().min(0).max(168),
]);
const pageSize = 26;
const utcDay = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});

function readPosition(raw: string | null) {
  if (!raw || raw.length > 200) return null;
  try {
    return (
      position.safeParse(JSON.parse(Buffer.from(raw, "base64url").toString()))
        .data ?? null
    );
  } catch {
    return null;
  }
}

function page<Row>(rows: Row[], key: (row: Row) => z.infer<typeof position>) {
  const items = rows.slice(0, pageSize);
  const last = items.at(-1);
  return {
    items,
    next:
      rows.length > pageSize && last
        ? Buffer.from(JSON.stringify(key(last))).toString("base64url")
        : null,
  };
}

interface WeekRow {
  startAt: Date;
  endAt: Date;
  timezone: string | null;
  replyStatus: string | null;
  supportStatus: string | null;
  replies: number | null;
  receipts: number | null;
  sats: bigint | null;
  correctedAt: Date | null;
  scheduled: number | null;
  published: number | null;
  failed: number | null;
}

function readWeeks(
  userId: string,
  pubkey: string,
  before: Date,
  beforeEnd: Date
) {
  return prisma.$queryRaw<WeekRow[]>`
    SELECT COALESCE(a."startAt", p."startAt") AS "startAt",
      COALESCE(a."endAt", p."endAt") AS "endAt",
      COALESCE(a.timezone, p.timezone) AS timezone,
      a."replyStatus", a."supportStatus", a.replies, a.receipts, a.sats,
      a."correctedAt", p.scheduled, p.published, p.failed
    FROM (
      SELECT * FROM "AnalyticsWeeklyArchive" WHERE "userId" = ${userId} AND "pubkey" = ${pubkey}
        AND ("startAt", "endAt") < (${before}, ${beforeEnd})
      ORDER BY "startAt" DESC, "endAt" DESC LIMIT ${pageSize + 1}
    ) a
    FULL JOIN (
      SELECT * FROM "AnalyticsPublishingWeek" WHERE "userId" = ${userId} AND "pubkey" = ${pubkey}
        AND ("startAt", "endAt") < (${before}, ${beforeEnd})
      ORDER BY "startAt" DESC, "endAt" DESC LIMIT ${pageSize + 1}
    ) p USING ("startAt", "endAt")
    ORDER BY "startAt" DESC, "endAt" DESC
    LIMIT ${pageSize + 1}
  `;
}

export async function loadAnalyticsHistory(
  userId: string,
  account: { pubkey: string; paid: boolean },
  search: URLSearchParams
) {
  const category =
    categories.safeParse(search.get("category")).data ?? "weekly";
  const cursor = readPosition(search.get("before"));
  const before = cursor ? new Date(cursor[0]) : new Date();
  const scope = { userId, pubkey: account.pubkey };
  if (!account.paid)
    return { paid: false, category: "weekly", items: [], next: null } as const;

  if (category === "audience") {
    const rows = await prisma.analyticsFollowerObservation.findMany({
      where: { userId, day: cursor ? { lt: before } : { lte: before } },
      orderBy: { day: "desc" },
      take: pageSize + 1,
      select: { day: true, checkedAt: true, count: true },
    });
    return {
      paid: true,
      category,
      ...page(
        rows.map((row) => ({ ...row, label: utcDay.format(row.day) })),
        (row) => [row.day.toISOString(), "", 0]
      ),
    } as const;
  }
  if (category === "content") {
    const last = z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .safeParse(cursor?.[1]).data;
    const rows = await prisma.analyticsContentCheckpoint.findMany({
      where: {
        ...scope,
        OR: [
          { publishedAt: { lt: before } },
          ...(cursor && last
            ? [
                { publishedAt: before, eventId: { lt: last } },
                {
                  publishedAt: before,
                  eventId: last,
                  hours: { lt: cursor[2] },
                },
              ]
            : []),
        ],
      },
      orderBy: [
        { publishedAt: "desc" },
        { eventId: "desc" },
        { hours: "desc" },
      ],
      take: pageSize + 1,
      select: {
        publishedAt: true,
        eventId: true,
        hours: true,
        format: true,
        covered: true,
        counts: true,
        correctedAt: true,
      },
    });
    const catalogued = new Set(
      rows.length
        ? (
            await prisma.trackedAuthorEvent.findMany({
              where: {
                userId,
                nostrEventId: { in: rows.map((row) => row.eventId) },
              },
              select: { nostrEventId: true },
            })
          ).map((row) => row.nostrEventId)
        : []
    );
    return {
      paid: true,
      category,
      ...page(
        rows.map((row) => ({
          ...row,
          catalogued: catalogued.has(row.eventId),
          label: utcDay.format(row.publishedAt),
          correctionLabel: row.correctedAt
            ? utcDay.format(row.correctedAt)
            : null,
        })),
        (row) => [row.publishedAt.toISOString(), row.eventId, row.hours]
      ),
    } as const;
  }
  const end = z.iso.datetime({ offset: true }).safeParse(cursor?.[1]).data;
  const rows = await readWeeks(
    userId,
    account.pubkey,
    before,
    end ? new Date(end) : before
  );
  return {
    paid: true,
    category,
    ...page(
      rows.map((row) => ({
        ...row,
        sats: row.sats?.toString() ?? null,
        label: new Intl.DateTimeFormat("en", {
          dateStyle: "medium",
          timeZone: row.timezone ?? "UTC",
        }).formatRange(row.startAt, new Date(+row.endAt - 1)),
        correctionLabel: row.correctedAt
          ? utcDay.format(row.correctedAt)
          : null,
      })),
      (row) => [row.startAt.toISOString(), row.endAt.toISOString(), 0]
    ),
  } as const;
}
