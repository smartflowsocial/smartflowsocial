import type {
  AuthorPage,
  AuthorStream,
  DiscoveredEvent,
  EventCountsSnapshot,
} from "~/features/nostrmash/parse";

export type { AuthorStream };

const STREAMS: AuthorStream[] = ["notes", "replies", "longform"];

export interface SyncState {
  nextCursor: string | null;
  backfillComplete: boolean;
  updatedAt: number;
}

export interface SnapshotTarget {
  userId: string;
  nostrEventId: string;
  postId: string | null;
}

export interface ObservationInput {
  userId: string;
  nostrEventId: string;
  postId: string | null;
  reactionCount: number | null;
  replyCount: number | null;
  repostCount: number | null;
  zapCount: number | null;
  zapMsats: bigint | null;
  countSource: CountSource | null;
  missingFromIndex: boolean;
  checkedAt: Date;
  firstIndexedAt?: Date;
  sourceMeasuredAt?: Date;
  projection?: string;
}

export type CountSource = "NOSTRMASH" | "NOSTR_CACHE";
export type SnapshotCheck =
  "nostrmash" | "nostr_cache" | "missing" | "unavailable";

export type SnapshotRead =
  | {
      status: "counts";
      counts: EventCountsSnapshot;
      source: CountSource;
      firstIndexedAt?: Date;
      sourceMeasuredAt?: Date;
      projection?: string;
    }
  | { status: "missing" }
  | { status: "unavailable" };

export interface PostAnalyticsSource {
  listAuthorPage(
    pubkey: string,
    stream: AuthorStream,
    cursor: string | null
  ): Promise<AuthorPage | null>;
  readSnapshot(eventId: string): Promise<SnapshotRead>;
  batch?: {
    size: number;
    read(ids: string[]): Promise<Map<string, SnapshotRead>>;
  };
}

export interface AnalyticsDirectory {
  listCandidateUserIds(): Promise<string[]>;
  isCollectionActive(userId: string): Promise<boolean>;
  indexPublished(userId: string): Promise<number>;
  pubkeyHex(userId: string): Promise<string | null>;
  postIdForEvent(userId: string, nostrEventId: string): Promise<string | null>;
  getSync(userId: string, stream: AuthorStream): Promise<SyncState | null>;
  saveSync(
    userId: string,
    stream: AuthorStream,
    state: { nextCursor: string | null; backfillComplete: boolean }
  ): Promise<void>;
  upsertTracked(row: {
    userId: string;
    event: DiscoveredEvent;
    postId: string | null;
  }): Promise<void>;
  oldestForSnapshot(
    userIds: string[],
    limit: number,
    checkedBefore: Date,
    prioritizeRecent?: boolean
  ): Promise<SnapshotTarget[]>;
  claimSnapshot(
    target: SnapshotTarget,
    checkedAt: Date,
    checkedBefore: Date
  ): Promise<boolean>;
  appendObservation(row: ObservationInput): Promise<void>;
  observeSnapshot?(outcome: SnapshotCheck): void;
}

export interface SweepResult {
  candidates: number;
  activeUsers: number;
  discovered: number;
  snapshotted: number;
  misses: number;
  skipped: number;
}

export interface SweepOptions {
  batchSize: number;
  concurrency: number;
  now?: Date;
  onCanonicalSnapshot?: (sample: CanonicalSnapshotSample) => void;
  onActiveAccounts?: (userIds: string[]) => void;
}

export interface CanonicalSnapshotSample {
  eventId: string;
  counts: EventCountsSnapshot;
}

export function pickDiscovery(
  syncs: Partial<Record<AuthorStream, SyncState | null>>
): { stream: AuthorStream; cursor: string | null; refresh: boolean } {
  for (const stream of STREAMS) {
    const state = syncs[stream];
    if (!state?.backfillComplete) {
      return { stream, cursor: state?.nextCursor ?? null, refresh: false };
    }
  }
  let oldest: AuthorStream = "notes";
  let oldestAt = Number.POSITIVE_INFINITY;
  for (const stream of STREAMS) {
    const at = syncs[stream]?.updatedAt ?? 0;
    if (at < oldestAt) {
      oldestAt = at;
      oldest = stream;
    }
  }
  return { stream: oldest, cursor: null, refresh: true };
}

async function mapPool<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let index = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, concurrency), items.length) },
    async () => {
      while (index < items.length) {
        const current = index;
        index += 1;
        const item = items[current];
        if (item !== undefined) await fn(item);
      }
    }
  );
  await Promise.all(workers);
}

async function loadSyncs(
  directory: AnalyticsDirectory,
  userId: string
): Promise<Partial<Record<AuthorStream, SyncState | null>>> {
  const entries = await Promise.all(
    STREAMS.map(
      async (stream) =>
        [stream, await directory.getSync(userId, stream)] as const
    )
  );
  return Object.fromEntries(entries);
}

/**
 * When the next stream was last checked. Missing rows count as never checked.
 * This follows the same stream order as {@link pickDiscovery}, so a failed
 * notes check does not keep the profile ahead of one that has never been read.
 */
function incompleteStaleness(
  syncs: Partial<Record<AuthorStream, SyncState | null>>
): number | null {
  for (const stream of STREAMS) {
    if (syncs[stream]?.backfillComplete) continue;
    return syncs[stream]?.updatedAt ?? 0;
  }
  return null;
}

function refreshStaleness(
  syncs: Partial<Record<AuthorStream, SyncState | null>>
): number {
  let oldest = Number.POSITIVE_INFINITY;
  for (const stream of STREAMS) {
    const at = syncs[stream]?.updatedAt ?? 0;
    if (at < oldest) oldest = at;
  }
  return oldest;
}

async function discoverAuthorPage(
  source: PostAnalyticsSource,
  directory: AnalyticsDirectory,
  userId: string,
  forcedStream?: AuthorStream
): Promise<
  | { ok: false; reason: "no_pubkey" | "unavailable" }
  | { ok: true; discovered: number }
> {
  const pubkey = await directory.pubkeyHex(userId);
  if (!pubkey) return { ok: false, reason: "no_pubkey" };
  const syncs = await loadSyncs(directory, userId);
  const pick = forcedStream
    ? { stream: forcedStream, cursor: null, refresh: false }
    : pickDiscovery(syncs);
  const page = await source.listAuthorPage(pubkey, pick.stream, pick.cursor);
  const previous = syncs[pick.stream];
  if (!page) {
    await directory.saveSync(userId, pick.stream, {
      nextCursor: previous?.nextCursor ?? null,
      backfillComplete: previous?.backfillComplete ?? false,
    });
    return { ok: false, reason: "unavailable" };
  }
  for (const event of page.events) {
    const postId = await directory.postIdForEvent(userId, event.nostrEventId);
    await directory.upsertTracked({ userId, event, postId });
  }
  if (!forcedStream || (!previous?.nextCursor && !previous?.backfillComplete)) {
    const backfillComplete = pick.refresh || page.nextCursor === null;
    await directory.saveSync(userId, pick.stream, {
      nextCursor: backfillComplete ? null : page.nextCursor,
      backfillComplete,
    });
  }
  return { ok: true, discovered: page.events.length };
}

export async function collectTrackedSnapshot(
  source: PostAnalyticsSource,
  directory: Pick<
    AnalyticsDirectory,
    "claimSnapshot" | "appendObservation" | "observeSnapshot"
  >,
  target: SnapshotTarget,
  checkedAt: Date,
  checkedBefore: Date,
  onCanonicalSnapshot?: SweepOptions["onCanonicalSnapshot"],
  prefetched?: SnapshotRead
): Promise<"miss" | "snapshot" | "skip" | "unavailable"> {
  if (!(await directory.claimSnapshot(target, checkedAt, checkedBefore)))
    return "skip";
  const snapshot =
    prefetched ?? (await source.readSnapshot(target.nostrEventId));
  if (snapshot.status === "unavailable") {
    directory.observeSnapshot?.("unavailable");
    return "unavailable";
  }
  const counts = snapshot.status === "counts" ? snapshot.counts : null;
  await directory.appendObservation({
    ...target,
    reactionCount: counts?.reactionCount ?? null,
    replyCount: counts?.replyCount ?? null,
    repostCount: counts?.repostCount ?? null,
    zapCount: counts?.zapCount ?? null,
    zapMsats: counts?.zapMsats ?? null,
    countSource: snapshot.status === "counts" ? snapshot.source : null,
    missingFromIndex: snapshot.status === "missing",
    checkedAt,
    ...(snapshot.status === "counts" && snapshot.firstIndexedAt
      ? { firstIndexedAt: snapshot.firstIndexedAt }
      : {}),
    ...(snapshot.status === "counts" && snapshot.sourceMeasuredAt
      ? {
          sourceMeasuredAt: snapshot.sourceMeasuredAt,
          projection: snapshot.projection,
        }
      : {}),
  });
  directory.observeSnapshot?.(
    snapshot.status === "counts"
      ? snapshot.source === "NOSTRMASH"
        ? "nostrmash"
        : "nostr_cache"
      : "missing"
  );
  if (snapshot.status === "counts" && snapshot.source === "NOSTRMASH") {
    onCanonicalSnapshot?.({
      eventId: target.nostrEventId,
      counts: snapshot.counts,
    });
  }
  return counts ? "snapshot" : "miss";
}

export async function prefetchCanonicalSnapshots(
  source: PostAnalyticsSource,
  targets: SnapshotTarget[],
  concurrency: number
) {
  const prefetched = new Map<string, SnapshotRead>();
  const batch = source.batch;
  if (!batch) return prefetched;
  const ids = [...new Set(targets.map((target) => target.nostrEventId))];
  const groups: string[][] = [];
  for (let offset = 0; offset < ids.length; offset += batch.size) {
    groups.push(ids.slice(offset, offset + batch.size));
  }
  await mapPool(groups, concurrency, async (group) => {
    try {
      const byId = await batch.read(group);
      for (const [id, row] of byId) prefetched.set(id, row);
    } catch {
      // The per-event read still runs for every unavailable batch member.
    }
  });
  return prefetched;
}

/**
 * Gather counts for tracked posts, with optional author discovery on page load.
 */
export async function collectUserPostAnalytics(
  source: PostAnalyticsSource,
  directory: AnalyticsDirectory,
  userId: string,
  options: {
    snapshotLimit: number;
    concurrency?: number;
    now?: Date;
    checkedBefore?: Date;
    discover?: boolean;
    /** Read this stream from the start, ignoring a finished or later stream. */
    stream?: AuthorStream;
  }
): Promise<{
  discovered: number;
  snapshotted: number;
  unavailable: boolean;
}> {
  if (!(await directory.isCollectionActive(userId))) {
    return { discovered: 0, snapshotted: 0, unavailable: false };
  }
  const checkedAt = options.now ?? new Date();
  await directory.indexPublished(userId);
  const discovery =
    options.discover === false
      ? null
      : await discoverAuthorPage(source, directory, userId, options.stream);
  const limit = Math.max(0, Math.floor(options.snapshotLimit));
  const checkedBefore = options.checkedBefore ?? checkedAt;
  const targets = await directory.oldestForSnapshot(
    [userId],
    limit,
    checkedBefore,
    true
  );
  let snapshotted = 0;
  await mapPool(targets, options.concurrency ?? 4, async (target) => {
    const outcome = await collectTrackedSnapshot(
      source,
      directory,
      target,
      checkedAt,
      checkedBefore
    );
    if (outcome === "snapshot") snapshotted += 1;
  });
  return {
    discovered: discovery?.ok ? discovery.discovered : 0,
    snapshotted,
    unavailable: discovery?.ok === false && discovery.reason === "unavailable",
  };
}

/**
 * Catalog paid profiles from NostrMash and append count snapshots.
 * Users who fail the paid gate are skipped. Stored rows are never deleted here.
 */
export async function runPostAnalyticsSweep(
  source: PostAnalyticsSource,
  directory: AnalyticsDirectory,
  options: SweepOptions
): Promise<SweepResult> {
  const result: SweepResult = {
    candidates: 0,
    activeUsers: 0,
    discovered: 0,
    snapshotted: 0,
    misses: 0,
    skipped: 0,
  };
  const batchSize = Math.max(1, Math.floor(options.batchSize));
  const checkedAt = options.now ?? new Date();
  const candidates = await directory.listCandidateUserIds();
  result.candidates = candidates.length;

  const active: string[] = [];
  for (const userId of candidates) {
    try {
      if (await directory.isCollectionActive(userId)) active.push(userId);
    } catch {
      result.skipped += 1;
    }
  }
  result.activeUsers = active.length;
  options.onActiveAccounts?.(active);
  if (active.length === 0) return result;

  const ranked: Array<{
    userId: string;
    staleness: number;
    incomplete: boolean;
  }> = [];
  for (const userId of active) {
    const syncs = await loadSyncs(directory, userId);
    const unfinished = incompleteStaleness(syncs);
    ranked.push({
      userId,
      staleness: unfinished ?? refreshStaleness(syncs),
      incomplete: unfinished !== null,
    });
  }
  const byStaleness = (
    left: { staleness: number; userId: string },
    right: { staleness: number; userId: string }
  ) =>
    left.staleness - right.staleness || left.userId.localeCompare(right.userId);
  const incomplete = ranked.filter((row) => row.incomplete).sort(byStaleness);
  const refreshed = ranked.filter((row) => !row.incomplete).sort(byStaleness);
  let discoverBudget = Math.floor(batchSize / 2);
  if (incomplete.length > 0) discoverBudget = Math.max(discoverBudget, 1);
  if (batchSize === 1 && incomplete.length > 0) discoverBudget = 1;
  const discoverUsers = (incomplete.length > 0 ? incomplete : refreshed)
    .slice(0, discoverBudget)
    .map((row) => row.userId);

  await mapPool(discoverUsers, options.concurrency, async (userId) => {
    try {
      await directory.indexPublished(userId);
      const discovered = await discoverAuthorPage(source, directory, userId);
      if (!discovered.ok) {
        result.skipped += 1;
        return;
      }
      result.discovered += discovered.discovered;
    } catch {
      result.skipped += 1;
    }
  });

  const snapshotBudget = Math.max(0, batchSize - discoverUsers.length);
  if (snapshotBudget === 0) return result;
  const targets = await directory.oldestForSnapshot(
    active,
    snapshotBudget,
    checkedAt
  );
  const prefetched = await prefetchCanonicalSnapshots(
    source,
    targets,
    options.concurrency
  );
  await mapPool(targets, options.concurrency, async (target) => {
    try {
      const outcome = await collectTrackedSnapshot(
        source,
        directory,
        target,
        checkedAt,
        checkedAt,
        options.onCanonicalSnapshot,
        prefetched.get(target.nostrEventId)
      );
      if (outcome === "miss") result.misses += 1;
      else if (outcome === "snapshot") result.snapshotted += 1;
      else result.skipped += 1;
    } catch {
      result.skipped += 1;
    }
  });

  return result;
}
