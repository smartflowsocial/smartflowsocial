import type { Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

import {
  baselineIssue,
  experimentDates,
  experimentInput,
  experimentOutcomeIssue,
  experimentStatistics,
  experimentStatsSchema,
  type ExperimentInput,
} from "../publishing-experiments";

import { checkpointCounts } from "./content-checkpoints.server";
import { lockAnalyticsHistory } from "./history-lock.server";

const rowLimit = 1500;

function parseExperiment(values: URLSearchParams | FormData) {
  return experimentInput.safeParse({
    queue: values.get("queue"),
    mode: values.get("mode"),
    format: values.get("format"),
    metric: values.get("metric"),
    slot: values.get("slot"),
    target: values.get("target"),
  }).data;
}

async function readStatistics(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  userId: string,
  pubkey: string,
  input: ExperimentInput,
  starts: Date,
  ends: Date,
  timezone: string,
  hour: number
) {
  const rows = await db.$queryRaw<
    Array<{ time: Date; format: string | null; counts: unknown }>
  >`
    SELECT p."publishedAt" AS time, a.format,
      CASE WHEN a.covered AND a."capturedAt" >= a."publishedAt" + INTERVAL '24 hours'
        THEN a.counts END AS counts
    FROM "AnalyticsQueuePublication" p
    LEFT JOIN "AnalyticsContentCheckpoint" a ON a."userId" = p."userId"
      AND a.pubkey = ${pubkey} AND a."eventId" = p."eventId" AND a.hours = 24
    WHERE p."userId" = ${userId} AND p."queueId" = ${input.queue}
      AND p.kind = 1 AND NOT p.recycled
      AND p."publishedAt" >= ${starts} AND p."publishedAt" < ${ends}
      AND (a."eventId" IS NOT NULL OR EXISTS (
        SELECT 1 FROM "Post" n
        WHERE n."userId" = p."userId" AND n."nostrEventId" = p."eventId"
          AND ((n."nostrEvent"->>'id' = p."eventId" AND n."nostrEvent"->>'pubkey' = ${pubkey})
            OR (n."signedEvent"->>'id' = p."eventId" AND n."signedEvent"->>'pubkey' = ${pubkey}))
      ))
    ORDER BY p."publishedAt", p."eventId"
    LIMIT ${rowLimit + 1}
  `;
  if (rows.length > rowLimit) return null;
  const posts = rows.map((row) => {
    const counts = checkpointCounts.safeParse(row.counts).data;
    return {
      time: row.time,
      format: row.format,
      value: !counts
        ? null
        : input.metric === "interactions"
          ? counts.reactions + counts.replies + counts.reposts
          : counts[input.metric],
    };
  });
  return experimentStatistics(posts, input.format, hour, starts, timezone);
}

const selectQueue = { id: true, name: true } as const;
const activeQueue = { isEnabled: true, status: "ACTIVE" as const };
const busyMessage =
  "Finish or cancel the current experiment before saving a new one.";
const limitMessage =
  "This queue exceeded the measurement limit for this period.";

export async function loadPublishingExperiments(
  userId: string,
  pubkey: string,
  timezone: string,
  search: URLSearchParams,
  now: Date
) {
  const where = { userId, pubkey };
  const requested = search.get("experiment");
  const [queues, recent, selected, account] = await Promise.all([
    prisma.queueType.findMany({
      where: { userId, ...activeQueue },
      select: selectQueue,
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    prisma.analyticsPublishingExperiment.findMany({
      where,
      take: 8,
      orderBy: [{ startsAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        queueName: true,
        mode: true,
        startsAt: true,
        reviewAt: true,
        cancelledAt: true,
      },
    }),
    requested && requested.length <= 64
      ? prisma.analyticsPublishingExperiment.findFirst({
          where: { ...where, id: requested },
        })
      : null,
    prisma.user.findUnique({
      where: { id: userId },
      select: { analyticsHistoryClearedAt: true },
    }),
  ]);
  const dates = experimentDates(now, timezone);
  const historyRestored =
    !account?.analyticsHistoryClearedAt ||
    account.analyticsHistoryClearedAt <= dates.baselineStart;
  const input = parseExperiment(search);
  const previewQueue = queues.some(({ id }) => id === input?.queue);
  const baseline =
    input && previewQueue && !selected && historyRestored
      ? await readStatistics(
          prisma,
          userId,
          pubkey,
          input,
          dates.baselineStart,
          dates.baselineEnd,
          timezone,
          input.slot
        )
      : null;
  const savedInput =
    selected &&
    experimentInput.safeParse({
      ...selected,
      queue: selected.queueId,
      slot: String(selected.slot),
      target: String(selected.target),
    }).data;
  const savedBaseline =
    selected && experimentStatsSchema.safeParse(selected.baseline).data;
  const finished = Boolean(
    selected && !selected.cancelledAt && selected.reviewAt <= now
  );
  const outcome =
    finished && selected && savedInput && savedBaseline
      ? await readStatistics(
          prisma,
          userId,
          pubkey,
          savedInput,
          selected.startsAt,
          selected.endsAt,
          selected.timezone,
          savedInput.mode === "timing" ? savedInput.target : savedInput.slot
        )
      : null;
  return {
    timezone,
    now,
    dates,
    queues,
    recent,
    input,
    baseline,
    mode:
      search.get("mode") === "frequency"
        ? ("frequency" as const)
        : ("timing" as const),
    issue:
      input && previewQueue && !selected
        ? !historyRestored
          ? "The baseline needs two weeks of history after Analytics was cleared."
          : baseline
            ? baselineIssue(input, baseline)
            : limitMessage
        : search.has("queue") && !selected
          ? "Select an available queue and enter a valid test."
          : null,
    busy: recent.some((row) => !row.cancelledAt && row.reviewAt > now),
    saved:
      selected && savedInput && savedBaseline
        ? {
            ...selected,
            input: savedInput,
            baseline: savedBaseline,
            finished,
            outcome,
            issue: finished
              ? outcome
                ? experimentOutcomeIssue(savedInput, savedBaseline, outcome)
                : limitMessage
              : null,
          }
        : null,
  };
}

export type PublishingExperimentsView = Awaited<
  ReturnType<typeof loadPublishingExperiments>
>;

export async function savePublishingExperiment(
  userId: string,
  pubkey: string,
  timezone: string,
  form: FormData,
  now: Date
) {
  const input = parseExperiment(form);
  if (!input) return { error: "Review the experiment settings before saving." };
  const dates = experimentDates(now, timezone);
  if (form.get("startsAt") !== dates.startsAt.toISOString()) {
    return {
      error: "The proposed dates changed. Refresh the preview before saving.",
    };
  }
  return prisma.$transaction(async (tx) => {
    const account = await lockAnalyticsHistory(tx, userId);
    if (!account) return { error: "The account is unavailable." };
    const where = { userId, pubkey, cancelledAt: null, reviewAt: { gt: now } };
    const active = await tx.analyticsPublishingExperiment.findFirst({ where });
    if (active) {
      return active.queueId === input.queue &&
        active.startsAt.getTime() === +dates.startsAt &&
        active.mode === input.mode &&
        active.format === input.format &&
        active.metric === input.metric &&
        active.slot === input.slot &&
        active.target === input.target
        ? { id: active.id }
        : { error: busyMessage };
    }
    if (
      account.analyticsHistoryClearedAt &&
      account.analyticsHistoryClearedAt > dates.baselineStart
    ) {
      return {
        error:
          "The baseline needs two weeks of history after Analytics was cleared.",
      };
    }
    const queue = await tx.queueType.findFirst({
      where: { id: input.queue, userId, ...activeQueue },
      select: selectQueue,
    });
    if (!queue) return { error: "Choose an available queue." };
    const baseline = await readStatistics(
      tx,
      userId,
      pubkey,
      input,
      dates.baselineStart,
      dates.baselineEnd,
      timezone,
      input.slot
    );
    if (!baseline) return { error: limitMessage };
    const error = baselineIssue(input, baseline);
    if (error) return { error };
    if (form.get("baseline") !== JSON.stringify(baseline)) {
      return {
        error: "The baseline changed. Refresh the preview before saving.",
      };
    }
    return tx.analyticsPublishingExperiment.create({
      data: {
        ...dates,
        userId,
        pubkey,
        timezone,
        queueId: queue.id,
        queueName: queue.name,
        mode: input.mode,
        format: input.format,
        metric: input.metric,
        slot: input.slot,
        target: input.target,
        baseline,
      },
      select: { id: true },
    });
  });
}

export async function cancelPublishingExperiment(
  userId: string,
  pubkey: string,
  id: FormDataEntryValue | null,
  now: Date
) {
  if (typeof id !== "string" || id.length > 64) return false;
  const result = await prisma.analyticsPublishingExperiment.updateMany({
    where: { id, userId, pubkey, cancelledAt: null, reviewAt: { gt: now } },
    data: { cancelledAt: now },
  });
  return result.count > 0;
}
