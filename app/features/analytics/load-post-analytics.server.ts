import { satsFromMsats } from "~/features/nostrmash/parse";
import { logWarning } from "~/lib/error-logger.server";

import { contentDateRange } from "./analytics-range.server";
import {
  CONTENT_PAGE_SIZE,
  readContentFilters,
  type ContentFilters,
} from "./content-catalog";
import { readAnalyticsPublicBookmarks } from "./content-formats.server";
import {
  loadContentIdeas,
  loadRisingContentTopics,
} from "./content-ideas.server";
import {
  readContentDistribution,
  readContentMilestones,
  readContentPostAge,
  readContentReactionBreakdown,
} from "./content-insights.server";
import type { ContentPreview } from "./content-preview";
import { readContentPreviews } from "./content-preview.server";
import {
  getTrackedContent,
  listAnalyticsFollowUps,
  listContentPage,
  listContentQueues,
} from "./data/content-catalog.server";
import {
  loadContentCheckpoints,
  loadFollowUpCheckpoints,
  mergeContentCheckpoints,
  saveContentCheckpoints,
} from "./data/content-checkpoints.server";
import { loadContentOpportunities } from "./data/content-opportunities.server";
import { loadDecliningReuses } from "./data/declining-reuses.server";
import {
  listPerformanceLatest,
  listPerformanceObservations,
  notesBackfillComplete,
} from "./data/post-analytics-store.server";
import { originalNoteQueue } from "./data/queue-cohort.server";
import {
  loadWorkActivityHistory,
  type WorkActivityHistory,
} from "./data/work-activity.server";
import { summarizeFollowUp } from "./follow-up-outcomes";
import type { Milestone } from "./milestones";
import { latestAgeCheckpoints } from "./post-age";
import { notePerformanceStatus, type NotePerformanceStatus } from "./status";
import type { CountSource } from "./sweep";

export interface AnalyticsCountView {
  reactions: number;
  replies: number;
  reposts: number;
  zaps: number;
  sats: number;
}

export interface AnalyticsHistoryPoint extends AnalyticsCountView {
  id: string;
  checkedAt: string;
  sourceMeasuredAt?: string | null;
  missingFromIndex: boolean;
  countSource: CountSource | null;
}

export interface AnalyticsNoteView {
  nostrEventId: string;
  kind: number;
  eventCreatedAt: string | null;
  contentExcerpt: string;
  publishedInSmartFlow: boolean;
  status: NotePerformanceStatus;
  counts: AnalyticsCountView | null;
  checkedAt: string | null;
  sourceMeasuredAt?: string | null;
  lastAttemptAt: string | null;
  hasNewerAttempt: boolean;
  countSource: CountSource | null;
}

export interface PostAnalyticsPageData {
  collectionActive: boolean;
  /** True once a notes check finished, including a check that found nothing. */
  notesIndexChecked: boolean;
  /** The latest notes check got no answer from NostrMash. */
  indexUnavailable: boolean;
  notes: AnalyticsNoteView[];
  previews: Record<string, ContentPreview>;
  filters: ContentFilters;
  dateError: string | null;
  queues: Awaited<ReturnType<typeof listContentQueues>>;
  hasMore: boolean;
  ideas: Awaited<ReturnType<typeof loadContentIdeas>>;
  risingTopics: Awaited<ReturnType<typeof loadRisingContentTopics>>;
  archiveIdeas: Awaited<ReturnType<typeof loadContentOpportunities>>;
  resting: Awaited<ReturnType<typeof loadDecliningReuses>>;
  timezone: string;
  showIdeas: boolean;
  selectionMissing: boolean;
  archivedWork?: { eventId: string; data: WorkActivityHistory };
  history: {
    nostrEventId: string;
    latest: AnalyticsNoteView;
    points: AnalyticsHistoryPoint[];
    distribution: Awaited<ReturnType<typeof readContentDistribution>>;
    firstIndexedAt: string | null;
    firstCanonicalSnapshotAt: string | null;
    reactions: Awaited<ReturnType<typeof readContentReactionBreakdown>>;
    publicBookmarks?: Awaited<ReturnType<typeof readAnalyticsPublicBookmarks>>;
    workActivity?: WorkActivityHistory | null;
    milestones: Milestone[];
    postAge: Awaited<ReturnType<typeof readContentPostAge>>;
    canRecycle: boolean;
    canCompareQueue: boolean;
    followUps: Array<{
      id: string;
      eventId: string | null;
      state: string;
      goalHours: number;
      goalMetric: string;
      result: number | null;
      measuredAt: string | null;
      covered: boolean;
      sourceResult: number | null;
    }>;
  } | null;
}

function formatUtc(date: Date | null, seconds = false): string | null {
  if (!date) return null;
  return `${date
    .toISOString()
    .replace("T", " ")
    .slice(0, seconds ? 19 : 16)} UTC`;
}

export function countsFrom(row: {
  reactionCount: number | null;
  replyCount: number | null;
  repostCount: number | null;
  zapCount: number | null;
  zapMsats: bigint | null;
}): AnalyticsCountView {
  return {
    reactions: row.reactionCount ?? 0,
    replies: row.replyCount ?? 0,
    reposts: row.repostCount ?? 0,
    zaps: row.zapCount ?? 0,
    sats: satsFromMsats(row.zapMsats),
  };
}

function noteView(
  note: Awaited<ReturnType<typeof listContentPage>>[number],
  latest: Awaited<ReturnType<typeof listPerformanceLatest>>[number] | undefined
): AnalyticsNoteView {
  const status = notePerformanceStatus(
    latest ?? null,
    note.lastSnapshotAttemptAt !== null
  );
  return {
    nostrEventId: note.nostrEventId,
    kind: note.kind,
    eventCreatedAt: formatUtc(note.eventCreatedAt),
    contentExcerpt: note.contentExcerpt,
    publishedInSmartFlow: note.postId !== null,
    status,
    counts:
      latest && (status === "counts" || status === "zero")
        ? countsFrom(latest)
        : null,
    checkedAt: formatUtc(latest?.checkedAt ?? note.lastSnapshotAttemptAt),
    sourceMeasuredAt: formatUtc(latest?.sourceMeasuredAt ?? null, true),
    lastAttemptAt: formatUtc(note.lastSnapshotAttemptAt),
    hasNewerAttempt: Boolean(
      latest &&
      note.lastSnapshotAttemptAt &&
      note.lastSnapshotAttemptAt > latest.checkedAt
    ),
    countSource: latest?.countSource ?? null,
  };
}

async function loadAgeHistory(
  userId: string,
  pubkey: string | undefined,
  selected: NonNullable<Awaited<ReturnType<typeof getTrackedContent>>>,
  collectionActive: boolean
) {
  const { kind, nostrEventId } = selected;
  if (!pubkey || (kind !== 1 && kind !== 30023))
    return { milestones: [], postAge: null };

  const [live, postAge, archived] = await Promise.all([
    readContentMilestones(pubkey, nostrEventId, kind),
    readContentPostAge(pubkey, nostrEventId, kind),
    loadContentCheckpoints(userId, pubkey, selected),
  ]);
  const observed = latestAgeCheckpoints(live, postAge?.series);
  if (collectionActive) {
    await saveContentCheckpoints(userId, pubkey, observed).catch(
      (error: unknown) =>
        logWarning("Content checkpoints could not be saved", {
          error: error instanceof Error ? error.message : String(error),
        })
    );
  }
  return { milestones: mergeContentCheckpoints(archived, observed), postAge };
}

export async function loadPostAnalyticsPage(args: {
  userId: string;
  collectionActive: boolean;
  selectedEventId: string | null;
  indexUnavailable?: boolean;
  filters?: ContentFilters;
  pubkey?: string;
  ideasPubkey?: string;
  timezone?: string | null;
}): Promise<PostAnalyticsPageData> {
  const filters = args.filters ?? readContentFilters(new URLSearchParams());
  const range = contentDateRange(args.timezone ?? null, filters);
  const [
    page,
    notesChecked,
    selected,
    queues,
    ideas,
    risingTopics,
    archiveIdeas,
    resting,
  ] = await Promise.all([
    listContentPage(
      args.userId,
      filters,
      undefined,
      range?.error ? null : range
    ),
    notesBackfillComplete(args.userId),
    args.selectedEventId
      ? getTrackedContent(args.userId, args.selectedEventId)
      : null,
    listContentQueues(args.userId),
    args.ideasPubkey ? loadContentIdeas(args.userId, args.ideasPubkey) : null,
    args.ideasPubkey ? loadRisingContentTopics(args.ideasPubkey) : null,
    args.ideasPubkey
      ? loadContentOpportunities(
          args.userId,
          args.ideasPubkey,
          new Date(),
          args.timezone ?? null
        )
      : [],
    args.ideasPubkey ? loadDecliningReuses(args.userId, args.ideasPubkey) : [],
  ]);
  const notes = page.slice(0, CONTENT_PAGE_SIZE);
  const previews = args.pubkey
    ? readContentPreviews(
        args.pubkey,
        selected
          ? [selected.nostrEventId]
          : notes.map((note) => note.nostrEventId),
        selected !== null
      )
    : null;
  const ids = new Set(notes.map((note) => note.nostrEventId));
  if (selected) ids.add(selected.nostrEventId);
  const latestRows = await listPerformanceLatest(args.userId, [...ids]);
  const latestById = new Map(latestRows.map((row) => [row.nostrEventId, row]));

  const noteViews = notes.map((note) =>
    noteView(note, latestById.get(note.nostrEventId))
  );

  let history: PostAnalyticsPageData["history"] = null;
  if (selected) {
    const latest = noteView(selected, latestById.get(selected.nostrEventId));
    const [
      points,
      distribution,
      age,
      linked,
      reactions,
      publicBookmarks,
      workActivity,
    ] = await Promise.all([
      listPerformanceObservations(args.userId, selected.nostrEventId),
      readContentDistribution(args.userId, selected.nostrEventId),
      loadAgeHistory(args.userId, args.pubkey, selected, args.collectionActive),
      listAnalyticsFollowUps(args.userId, selected.nostrEventId),
      args.collectionActive && latest.status !== "missing"
        ? readContentReactionBreakdown(
            selected.nostrEventId,
            latest.countSource === "NOSTRMASH" && latest.counts?.reactions === 0
          )
        : null,
      args.collectionActive &&
      (selected.kind === 1 || selected.kind === 30023) &&
      latest.status !== "missing"
        ? readAnalyticsPublicBookmarks(selected.nostrEventId)
        : null,
      args.pubkey && (selected.kind === 1 || selected.kind === 30023)
        ? loadWorkActivityHistory(
            { userId: args.userId, pubkey: args.pubkey },
            selected.nostrEventId,
            args.timezone ?? null,
            filters,
            new Date()
          )
        : null,
    ]);
    const linkedIds = linked.flatMap((post) =>
      post.currentState === "PUBLISHED" && post.nostrEventId
        ? [post.nostrEventId]
        : []
    );
    const linkedMeasurements =
      args.pubkey && linkedIds.length
        ? mergeContentCheckpoints(
            ...(await Promise.all([
              loadFollowUpCheckpoints(args.userId, args.pubkey, linkedIds),
              readContentMilestones(args.pubkey),
            ]))
          )
        : [];
    const outcomeCheckpoints = mergeContentCheckpoints(
      age.milestones,
      linkedMeasurements
    );
    history = {
      nostrEventId: selected.nostrEventId,
      latest,
      distribution,
      firstIndexedAt: formatUtc(selected.firstIndexedAt, true),
      firstCanonicalSnapshotAt: formatUtc(
        selected.firstCanonicalSnapshotAt,
        true
      ),
      reactions,
      publicBookmarks,
      workActivity,
      ...age,
      canRecycle: selected.post?.isRecyclable === true,
      canCompareQueue:
        Boolean(args.pubkey) &&
        Boolean(originalNoteQueue(args.userId, selected)),
      followUps: linked.map((post) => ({
        id: post.id,
        eventId: post.nostrEventId,
        state: post.currentState,
        ...summarizeFollowUp(post, outcomeCheckpoints, selected.nostrEventId),
      })),
      points: points.map((point) => ({
        id: point.id,
        checkedAt: formatUtc(point.checkedAt) ?? "",
        sourceMeasuredAt: formatUtc(point.sourceMeasuredAt, true),
        missingFromIndex: point.missingFromIndex,
        countSource: point.countSource,
        ...countsFrom(point),
      })),
    };
  }

  const missingId = !selected && args.selectedEventId;
  const archived =
    args.pubkey && missingId && /^[0-9a-f]{64}$/.test(missingId)
      ? await loadWorkActivityHistory(
          { userId: args.userId, pubkey: args.pubkey },
          missingId,
          args.timezone ?? null,
          filters,
          new Date()
        )
      : null;
  return {
    collectionActive: args.collectionActive,
    notesIndexChecked: noteViews.length > 0 || notesChecked,
    indexUnavailable: args.indexUnavailable === true && noteViews.length === 0,
    notes: noteViews,
    previews: (await previews) ?? {},
    filters,
    dateError: range?.error ?? null,
    queues,
    hasMore: page.length > CONTENT_PAGE_SIZE,
    ideas:
      ideas?.filter(
        (idea) => !resting.some((row) => row.events.includes(idea.event_id))
      ) ?? null,
    risingTopics,
    archiveIdeas,
    resting: resting.slice(0, 5),
    timezone: args.timezone ?? "UTC",
    showIdeas: Boolean(args.ideasPubkey),
    selectionMissing: Boolean(args.selectedEventId && !selected),
    archivedWork:
      archived?.knownWork && missingId
        ? { eventId: missingId, data: archived }
        : undefined,
    history,
  };
}
