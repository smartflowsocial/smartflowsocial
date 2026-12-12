import { Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

import {
  deliveryCount,
  deliveryGraceMinutes,
  deliveryPageSize,
  deliveryTotals,
  type DeliveryGroup,
  type DeliveryOutcome,
} from "../publishing-delivery";

import { failedPublishingItemUrl } from "./publishing-analytics.server";

interface DeliveryCount {
  queueId: string | null;
  queueName: string | null;
  outcome: DeliveryOutcome;
  count: number;
}

interface DeliveryItem {
  kind: "post" | "article";
  id: string;
  queueId: string | null;
  queueName: string | null;
  name: string | null;
  scheduledAt: Date;
  publishedAt: Date | null;
  eventId: string | null;
  dependencyMode: string;
  parentScheduledActionId: string | null;
  outcome: DeliveryOutcome;
}

interface DeliveryRange {
  userId: string;
  start: Date;
  end: Date;
  now: Date;
}

function scheduledDelivery({ userId, start, end, now }: DeliveryRange) {
  const eligible = Prisma.sql`
    "userId" = ${userId} AND "scheduledAtUtc" >= ${start}
    AND "scheduledAtUtc" < ${end} AND "scheduledAtUtc" <= ${now}
    AND "currentState" IN ('PUBLISHED', 'FAILED', 'SCHEDULED', 'PUBLISHING')
  `;
  return Prisma.sql`
    WITH scheduled AS (
      SELECT 'post' AS kind, id, "queueTypeId", caption AS name,
        "scheduledAtUtc" AS "scheduledAt", "publishedAt",
        "nostrEventId" AS "eventId", "dependencyMode"::text,
        "parentScheduledActionId", "currentState", "queueHoldStatus"
      FROM "Post" WHERE ${eligible}
      UNION ALL
      SELECT 'article', id, "queueTypeId", title,
        "scheduledAtUtc", "publishedAt", "nostrEventId", 'standalone',
        NULL::text, "currentState", "queueHoldStatus"
      FROM "LongFormPost" WHERE ${eligible}
    ), delivery AS (
      SELECT s.*, q.id AS "queueId", q.name AS "queueName", CASE
        WHEN s."currentState" = 'PUBLISHED' THEN CASE
          WHEN s."publishedAt" IS NULL OR s."publishedAt" > ${now}
            THEN 'timing-unavailable'
          WHEN s."publishedAt" <= s."scheduledAt" +
            make_interval(mins => ${deliveryGraceMinutes}::int) THEN 'on-time'
          ELSE 'late'
        END
        WHEN s."currentState" = 'FAILED' THEN 'failed'
        WHEN s."queueHoldStatus" <> 'NONE' THEN 'held'
        WHEN s."scheduledAt" + make_interval(mins => ${deliveryGraceMinutes}::int)
          < ${now} THEN 'overdue'
        ELSE 'waiting'
      END AS outcome
      FROM scheduled s
      LEFT JOIN "QueueType" q ON q.id = s."queueTypeId" AND q."userId" = ${userId}
    )
  `;
}

function readDeliveryCounts(
  client: Pick<Prisma.TransactionClient, "$queryRaw">,
  delivery: Prisma.Sql
) {
  return client.$queryRaw<DeliveryCount[]>`
    ${delivery}
    SELECT "queueId", "queueName", outcome, count(*)::int AS count
    FROM delivery GROUP BY "queueId", "queueName", outcome
    ORDER BY "queueName" ASC NULLS LAST, "queueId" ASC, outcome ASC
  `;
}

function groupDeliveryCounts(rows: DeliveryCount[]) {
  const groups = new Map<string, DeliveryGroup>();
  for (const row of rows) {
    const id = row.queueId ?? "none";
    const group = groups.get(id) ?? {
      id,
      name: row.queueName ?? "Without a queue",
      counts: {},
    };
    group.counts[row.outcome] = row.count;
    groups.set(id, group);
  }
  return [...groups.values()];
}

export async function collectDeliveryGroups(
  client: Pick<Prisma.TransactionClient, "$queryRaw">,
  range: DeliveryRange
) {
  return groupDeliveryCounts(
    await readDeliveryCounts(client, scheduledDelivery(range))
  );
}

export async function readPublishingDelivery(
  args: DeliveryRange & {
    queue: string | null;
    outcome: DeliveryOutcome | null;
    page: number;
  }
) {
  const { userId, queue, outcome, page } = args;
  const delivery = scheduledDelivery(args);
  const queueFilter =
    queue === null
      ? Prisma.empty
      : queue === "none"
        ? Prisma.sql`AND "queueId" IS NULL`
        : Prisma.sql`AND "queueId" = ${queue}`;
  const [counts, items] = await prisma.$transaction(
    [
      readDeliveryCounts(prisma, delivery),
      prisma.$queryRaw<DeliveryItem[]>`
        ${delivery}
        SELECT kind, id, "queueId", "queueName", name, "scheduledAt",
          CASE WHEN outcome IN ('on-time', 'late') THEN "publishedAt" END AS "publishedAt",
          CASE WHEN EXISTS (
            SELECT 1 FROM "TrackedAuthorEvent" t
            WHERE t."userId" = ${userId} AND t."nostrEventId" = delivery."eventId"
          ) THEN "eventId" END AS "eventId",
          "dependencyMode", "parentScheduledActionId", outcome
        FROM delivery
        WHERE true ${queueFilter}
          ${outcome === null ? Prisma.empty : Prisma.sql`AND outcome = ${outcome}`}
        ORDER BY "scheduledAt" DESC, kind ASC, id ASC
        LIMIT ${deliveryPageSize}
        OFFSET ${(page - 1) * deliveryPageSize}
      `,
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
  );
  const groups = groupDeliveryCounts(counts);
  const totals = deliveryTotals(groups);
  const filtered = queue
    ? (groups.find(({ id }) => id === queue)?.counts ?? {})
    : totals;
  return {
    groups,
    totals,
    matches: outcome ? (filtered[outcome] ?? 0) : deliveryCount(filtered),
    items: items.map((item) => ({
      id: item.id,
      kind: item.kind,
      name: item.name,
      queueName: item.queueName,
      outcome: item.outcome,
      scheduledAt: item.scheduledAt.toISOString(),
      publishedAt: item.publishedAt?.toISOString() ?? null,
      href: itemHref(item),
    })),
  };
}

function itemHref(item: DeliveryItem) {
  switch (item.outcome) {
    case "on-time":
    case "late":
    case "timing-unavailable":
      return item.eventId && /^[a-f0-9]{64}$/.test(item.eventId)
        ? `/dashboard/analytics?view=content&event=${item.eventId}`
        : null;
    case "overdue":
    case "waiting":
    case "held":
      return item.queueId
        ? `/dashboard/scheduled?queueType=${encodeURIComponent(item.queueId)}`
        : "/dashboard/scheduled";
    case "failed":
      return failedPublishingItemUrl(item);
  }
}
