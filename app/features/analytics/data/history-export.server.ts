import { prisma } from "~/lib/prisma.server";

const pageSize = 250;

async function* records<Row, Cursor>(
  type: string,
  read: (cursor: Cursor | undefined) => Promise<Row[]>,
  key: (row: Row) => Cursor
) {
  let cursor: Cursor | undefined;
  do {
    const rows: Row[] = await read(cursor);
    for (const row of rows) yield { type, data: row };
    const last = rows.at(-1);
    cursor = last && rows.length === pageSize ? key(last) : undefined;
  } while (cursor !== undefined);
}

interface WeekCursor {
  userId: string;
  pubkey: string;
  startAt: Date;
  endAt: Date;
}

interface ContentCursor {
  userId: string;
  pubkey: string;
  eventId: string;
  hours: number;
}

async function* exportHistory(userId: string) {
  yield {
    type: "smartflowsocial.analytics",
    version: 1,
    exportedAt: new Date().toISOString(),
    metricDefinitions: {
      followers: {
        source: "nostrmash",
        definition: "legacy-indexed-follower-count",
        version: 1,
        coverage: "locally_indexed",
        observedAtField: "checkedAt",
      },
      audience: {
        source: "nostrmash",
        definition: "local-audience-v1",
        coverage: "locally_indexed",
        observedAtField: "observed_at",
        checkedAtField: "checkedAt",
      },
    },
  };
  const page = {
    where: { userId },
    take: pageSize,
    omit: { userId: true },
  } as const;

  yield* records(
    "weekly",
    (id: WeekCursor | undefined) =>
      prisma.analyticsWeeklyArchive.findMany({
        ...page,
        orderBy: [{ pubkey: "asc" }, { startAt: "asc" }, { endAt: "asc" }],
        cursor: id ? { userId_pubkey_startAt_endAt: id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ pubkey, startAt, endAt }) => ({ userId, pubkey, startAt, endAt })
  );

  yield* records(
    "performance-week",
    (id: WeekCursor | undefined) =>
      prisma.analyticsPerformanceWeek.findMany({
        ...page,
        where: { userId, detailed: true },
        orderBy: [{ pubkey: "asc" }, { startAt: "asc" }, { endAt: "asc" }],
        cursor: id
          ? { userId_pubkey_startAt_endAt_detailed: { ...id, detailed: true } }
          : undefined,
        skip: id ? 1 : 0,
      }),
    ({ pubkey, startAt, endAt }) => ({ userId, pubkey, startAt, endAt })
  );
  yield* records(
    "participation",
    (id: (WeekCursor & { lookback: number }) | undefined) =>
      prisma.analyticsWeeklyParticipation.findMany({
        ...page,
        orderBy: [
          { pubkey: "asc" },
          { startAt: "asc" },
          { endAt: "asc" },
          { lookback: "asc" },
        ],
        cursor: id ? { userId_pubkey_startAt_endAt_lookback: id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ pubkey, startAt, endAt, lookback }) => ({
      userId,
      pubkey,
      startAt,
      endAt,
      lookback,
    })
  );
  yield* records(
    "work-activity-day",
    (id: WeekCursor | undefined) =>
      prisma.analyticsWorkActivityDay.findMany({
        ...page,
        omit: { userId: true, digest: true },
        orderBy: [{ pubkey: "asc" }, { startAt: "asc" }, { endAt: "asc" }],
        cursor: id ? { userId_pubkey_startAt_endAt: id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ pubkey, startAt, endAt }) => ({ userId, pubkey, startAt, endAt })
  );
  yield* records(
    "work-activity",
    (id: (WeekCursor & { eventId: string }) | undefined) =>
      prisma.analyticsWorkActivity.findMany({
        ...page,
        orderBy: [
          { pubkey: "asc" },
          { startAt: "asc" },
          { endAt: "asc" },
          { eventId: "asc" },
        ],
        cursor: id ? { userId_pubkey_startAt_endAt_eventId: id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ pubkey, startAt, endAt, eventId }) => ({
      userId,
      pubkey,
      startAt,
      endAt,
      eventId,
    })
  );

  yield* records(
    "followers",
    (day: Date | undefined) =>
      prisma.analyticsFollowerObservation.findMany({
        ...page,
        orderBy: { day: "asc" },
        cursor: day ? { userId_day: { userId, day } } : undefined,
        skip: day ? 1 : 0,
      }),
    ({ day }) => day
  );

  yield* records(
    "audience",
    (id: { version: string; day: Date } | undefined) =>
      prisma.analyticsAudienceObservation.findMany({
        ...page,
        orderBy: [{ version: "asc" }, { day: "asc" }],
        cursor: id ? { userId_version_day: { userId, ...id } } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ version, day }) => ({ version, day })
  );

  yield* records(
    "checkpoint",
    (id: ContentCursor | undefined) =>
      prisma.analyticsContentCheckpoint.findMany({
        ...page,
        orderBy: [{ pubkey: "asc" }, { eventId: "asc" }, { hours: "asc" }],
        cursor: id ? { userId_pubkey_eventId_hours: id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ pubkey, eventId, hours }) => ({ userId, pubkey, eventId, hours })
  );
  yield* records(
    "follower-activity-snapshot",
    (id: string | undefined) =>
      prisma.analyticsFollowerActivityArchive.findMany({
        ...page,
        orderBy: { id: "asc" },
        cursor: id ? { id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ id }) => id
  );

  yield* records(
    "opportunity-preference",
    (
      id: { userId: string; pubkey: string; sourcePostId: string } | undefined
    ) =>
      prisma.analyticsOpportunityPreference.findMany({
        ...page,
        orderBy: [{ pubkey: "asc" }, { sourcePostId: "asc" }],
        cursor: id ? { userId_pubkey_sourcePostId: id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ pubkey, sourcePostId }) => ({ userId, pubkey, sourcePostId })
  );
  yield* records(
    "opportunity-observation",
    (id: string | undefined) =>
      prisma.analyticsOpportunityObservation.findMany({
        ...page,
        orderBy: { id: "asc" },
        cursor: id ? { id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ id }) => id
  );
  const reset = await prisma.user.findUnique({
    where: { id: userId },
    select: { analyticsHistoryClearedAt: true },
  });
  yield* records(
    "follow-up",
    (draftId: string | undefined) =>
      prisma.analyticsFollowUp.findMany({
        ...page,
        where: {
          userId,
          draft: {
            userId,
            createdAt: { gte: reset?.analyticsHistoryClearedAt ?? undefined },
          },
        },
        orderBy: { draftId: "asc" },
        cursor: draftId ? { draftId } : undefined,
        skip: draftId ? 1 : 0,
      }),
    ({ draftId }) => draftId
  );

  yield* records(
    "engagement-day",
    (id: (WeekCursor & { metric: string }) | undefined) =>
      prisma.analyticsEngagementDay.findMany({
        ...page,
        orderBy: [
          { pubkey: "asc" },
          { metric: "asc" },
          { startAt: "asc" },
          { endAt: "asc" },
        ],
        cursor: id ? { userId_pubkey_metric_startAt_endAt: id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ pubkey, metric, startAt, endAt }) => ({
      userId,
      pubkey,
      metric,
      startAt,
      endAt,
    })
  );
  yield* records(
    "post-observation",
    (id: string | undefined) =>
      prisma.postPerformanceObservation.findMany({
        ...page,
        orderBy: { id: "asc" },
        cursor: id ? { id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ id }) => id
  );
  yield* records(
    "queue-publication",
    (eventId: string | undefined) =>
      prisma.analyticsQueuePublication.findMany({
        ...page,
        orderBy: { eventId: "asc" },
        cursor: eventId ? { userId_eventId: { userId, eventId } } : undefined,
        skip: eventId ? 1 : 0,
      }),
    ({ eventId }) => eventId
  );
  yield* records(
    "publishing",
    (id: WeekCursor | undefined) =>
      prisma.analyticsPublishingWeek.findMany({
        ...page,
        orderBy: [{ pubkey: "asc" }, { startAt: "asc" }, { endAt: "asc" }],
        cursor: id ? { userId_pubkey_startAt_endAt: id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ pubkey, startAt, endAt }) => ({ userId, pubkey, startAt, endAt })
  );
  yield* records(
    "publishing-experiment",
    (id: string | undefined) =>
      prisma.analyticsPublishingExperiment.findMany({
        ...page,
        orderBy: { id: "asc" },
        cursor: id ? { id } : undefined,
        skip: id ? 1 : 0,
      }),
    ({ id }) => id
  );
  yield* records(
    "correction",
    (id: bigint | undefined) =>
      prisma.analyticsHistoryCorrection.findMany({
        ...page,
        orderBy: { id: "asc" },
        cursor: id === undefined ? undefined : { id },
        skip: id === undefined ? 0 : 1,
      }),
    ({ id }) => id
  );
}

export function downloadAnalyticsHistory(userId: string) {
  const iterator = exportHistory(userId);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const row = await iterator.next();
      if (row.done) controller.close();
      else {
        const json = JSON.stringify(row.value, (_key, value: unknown) =>
          typeof value === "bigint" ? value.toString() : value
        );
        controller.enqueue(encoder.encode(json + "\n"));
      }
    },
    async cancel() {
      await iterator.return(undefined);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Content-Disposition":
        'attachment; filename="smartflow-analytics-history.jsonl"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
