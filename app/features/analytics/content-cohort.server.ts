import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

import {
  readContentMilestones,
  readContentPostAge,
} from "./content-insights.server";
import { buildContentPreview, type ContentPreview } from "./content-preview";
import { readContentPreviews } from "./content-preview.server";
import { getTrackedContent } from "./data/content-catalog.server";
import { checkpointCounts } from "./data/content-checkpoints.server";
import {
  originalNoteQueue,
  queueCohortLimit,
  readQueueCheckpoints,
} from "./data/queue-cohort.server";
import {
  type Milestone,
  type MilestoneMetric,
  milestoneMetrics,
  quantile,
} from "./milestones";
import { latestAgeCheckpoints } from "./post-age";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const checkpoint = z.enum(["1", "24", "168"]);
const metricType = z.enum(milestoneMetrics);
const cohortFormat = z.enum(["same", "all"]);
const noteFormat = z.enum(["text", "image", "link", "video"]);
const checkedAt = z.iso.datetime({ offset: true });
const count = z.int().nonnegative();
const estimate = z.number().nonnegative().nullable();
const evidencePageSize = 12;
const cursorType = z
  .string()
  .max(1024)
  .regex(/^[A-Za-z0-9_-]+$/);
const cohortResponse = z.object({
  pubkey: hex,
  event: hex,
  hours: z.union([z.literal(1), z.literal(24), z.literal(168)]),
  metric: metricType,
  format: cohortFormat,
  as_of: checkedAt,
  eligible_from: count,
  eligible_before: count,
  subject_format: noteFormat,
  subject_value: count.nullable(),
  subject_captured_at: checkedAt.nullable(),
  eligible: count,
  excluded_uncovered: count,
  lower_quartile: estimate,
  median: estimate,
  upper_quartile: estimate,
  items: z
    .array(
      z.object({
        id: hex,
        created_at: count,
        value: count,
        captured_at: checkedAt,
      })
    )
    .max(evidencePageSize),
  next_cursor: cursorType.optional(),
});

async function loadQueueEvidence(
  userId: string,
  pubkey: string,
  queueId: string,
  event: string,
  hours: Milestone["hours"],
  metric: MilestoneMetric,
  cursor: string | undefined
) {
  const rows = await readQueueCheckpoints(
    userId,
    pubkey,
    queueId,
    event,
    hours
  );
  const subject = rows.find((row) => row.eventId === event);
  if (!subject)
    throw new Response("Original queue note unavailable", { status: 404 });

  const offset =
    cursor && /^\d{1,3}$/.test(cursor) && Number(cursor) < queueCohortLimit
      ? Number(cursor)
      : 0;
  const candidates = rows.filter((row) => row.eventId !== event);
  const sample = candidates.slice(0, queueCohortLimit);
  const measurement = (row: (typeof rows)[number]) => {
    if (
      !row.capturedAt ||
      +row.capturedAt < +row.publishedAt + hours * 3600_000
    )
      return null;
    const counts = checkpointCounts.safeParse(row.counts).data;
    return counts
      ? {
          value: counts[metric],
          capturedAt: row.capturedAt.toISOString(),
        }
      : null;
  };
  const peers = sample.flatMap((note) => {
    const measured = note.covered ? measurement(note) : null;
    return measured ? [{ note, ...measured }] : [];
  });
  peers.sort(
    (a, b) =>
      b.value - a.value ||
      +b.note.publishedAt - +a.note.publishedAt ||
      a.note.eventId.localeCompare(b.note.eventId)
  );
  const values = peers.map((peer) => peer.value).reverse();
  const at = (fraction: number) =>
    values.length < 10 ? null : quantile(values, fraction);
  const selected = measurement(subject);
  const items = peers.slice(offset, offset + evidencePageSize);
  const next = offset + evidencePageSize;
  return {
    cursor: offset ? String(offset) : undefined,
    limited: candidates.length > sample.length,
    subjectWarning: subject.hasWarning,
    observed: !subject.covered && selected?.value ? selected : null,
    previews: Object.fromEntries(
      items.map(({ note }) => [
        note.eventId,
        buildContentPreview(
          1,
          note.contentExcerpt,
          note.hasWarning ? [["content-warning"]] : []
        ),
      ])
    ),
    cohort: {
      as_of: null,
      subject_format: null,
      subject_value: subject.covered ? (selected?.value ?? null) : null,
      eligible: peers.length,
      excluded_uncovered: sample.length - peers.length,
      lower_quartile: at(0.25),
      median: at(0.5),
      upper_quartile: at(0.75),
      items: items.map(({ note, value, capturedAt }) => ({
        id: note.eventId,
        created_at: +note.publishedAt / 1000,
        value,
        captured_at: capturedAt,
      })),
      next_cursor: next < peers.length ? String(next) : undefined,
    },
  };
}

export async function loadContentCohort(
  userId: string,
  pubkey: string,
  params: URLSearchParams
) {
  const event = hex.safeParse(params.get("event")).data;
  const hours = checkpoint.safeParse(params.get("hours")).data ?? "24";
  const metric = metricType.safeParse(params.get("metric")).data ?? "replies";
  const scope = params.get("format");
  const format =
    scope === "queue" ? scope : (cohortFormat.safeParse(scope).data ?? "same");
  const cursor = cursorType.safeParse(params.get("cursor")).data;
  const note = event ? await getTrackedContent(userId, event) : null;
  if (!event || note?.kind !== 1)
    throw new Response("Original note unavailable", { status: 404 });

  const preview = buildContentPreview(note.kind, note.contentExcerpt);
  const queue = originalNoteQueue(userId, note);
  const title = preview.caption || preview.label;
  if (format === "queue") {
    if (!queue)
      throw new Response("Original queue note unavailable", { status: 404 });
    const { subjectWarning, ...evidence } = await loadQueueEvidence(
      userId,
      pubkey,
      queue.id,
      event,
      hours === "1" ? 1 : hours === "168" ? 168 : 24,
      metric,
      cursor
    );
    return {
      event,
      hours,
      metric,
      format,
      title: subjectWarning ? "Content warning" : title,
      queueName: queue.name,
      ...evidence,
    };
  }

  const request = new URLSearchParams({ event, hours, metric, format });
  if (cursor) request.set("cursor", cursor);
  const response = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/cohort?${request}`,
    { timeoutMs: 2000 }
  );
  const source = cohortResponse.safeParse(
    response?.status === 200 ? response.body : null
  ).data;
  const previews: Record<string, ContentPreview> = {};
  const base = {
    event,
    hours,
    metric,
    format,
    title,
    queueName: queue?.name ?? null,
    limited: false,
    cursor,
    previews,
    observed: null,
  };
  if (
    source?.pubkey !== pubkey ||
    source.event !== event ||
    source.hours !== Number(hours) ||
    source.metric !== metric ||
    source.format !== format ||
    source.eligible_before !== source.eligible_from + 90 * 86_400 ||
    source.items.length > source.eligible ||
    (source.subject_value === null) !== (source.subject_captured_at === null)
  )
    return { ...base, cohort: null };
  const { lower_quartile: lower, median, upper_quartile: upper } = source;
  const statistics =
    lower !== null && median !== null && upper !== null
      ? lower <= median && median <= upper
      : lower === null &&
        median === null &&
        upper === null &&
        source.eligible < 10;
  if (
    !statistics ||
    source.eligible >= 10 !== (median !== null) ||
    new Set(source.items.map((row) => row.id)).size !== source.items.length ||
    source.items.some(
      (row) =>
        row.id === event ||
        row.created_at < source.eligible_from ||
        row.created_at >= source.eligible_before
    )
  )
    return { ...base, cohort: null };
  const [evidencePreviews, milestones, age] = await Promise.all([
    source.items.length
      ? readContentPreviews(
          pubkey,
          source.items.map((row) => row.id)
        )
      : previews,
    source.subject_value === null ? readContentMilestones(pubkey, event) : [],
    source.subject_value === null ? readContentPostAge(pubkey, event) : null,
  ]);
  const subject = latestAgeCheckpoints(milestones, age?.series).find(
    (point) =>
      point.id === event &&
      point.hours === source.hours &&
      point.created_at === source.eligible_before &&
      point.format === source.subject_format &&
      !point.covered &&
      point[metric] > 0
  );
  return {
    ...base,
    cohort: source,
    previews: evidencePreviews,
    observed: subject
      ? { value: subject[metric], capturedAt: subject.captured_at }
      : null,
  };
}

export type ContentCohortView = Awaited<ReturnType<typeof loadContentCohort>>;
