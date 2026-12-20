import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { env } from "~/lib/env.server";
import { logWarning } from "~/lib/error-logger.server";

const pubkey = z.string().regex(/^[0-9a-f]{64}$/);
const pair = z.object({ follower_pubkey: pubkey, followed_pubkey: pubkey });
const evidence = pair.extend({
  status: z.enum(["present", "absent", "unknown"]),
  reason: z
    .enum([
      "missing_contact_list",
      "projection_pending",
      "projection_inconsistent",
      "winner_conflict",
      "deleted_winner",
      "accepted_winner_ahead",
      "raw_contact_list_missing",
      "verification_over_budget",
    ])
    .optional(),
  source_event_id: pubkey.optional(),
  published_at: z.int().optional(),
  first_indexed_at: z.iso.datetime({ offset: true }).optional(),
});
const reply = z.object({
  coverage: z.literal("locally_indexed"),
  as_of: z.iso.datetime({ offset: true }),
  items: z.array(evidence).max(50),
});

type Pair = z.infer<typeof pair>;
type Evidence = z.infer<typeof evidence>;

const PAIRS_PER_REQUEST = 50;
export const MAX_CHECKED_PAIRS = 2_000;
const DECISION_DEADLINE_MS = 8_000;
const READ_TIMEOUT_MS = 2_000;
const MAX_IN_FLIGHT = 4;
const MAX_ROSTER_SIZE = 1_000;

function pairKey({ follower_pubkey, followed_pubkey }: Pair) {
  return `${follower_pubkey}:${followed_pubkey}`;
}

export type RelationshipIssue =
  | { reason: "candidate_limit" | "roster_limit"; limit: number }
  | {
      reason:
        | "unsupported_backend"
        | "backend_configuration"
        | "verification_incomplete"
        | "backend_unavailable"
        | "invalid_owner"
        | "checkpoint_background"
        | "checkpoint_progress"
        | "checkpoint_expired"
        | "checkpoint_retry_limit"
        | "checkpoint_conflict"
        | "mutual_traversal_pending"
        | "mutual_owner_changed"
        | "backend_rate_limited";
    };

function backendIssue(status: number | undefined): RelationshipIssue {
  if (status === 404 || status === 405 || status === 501)
    return { reason: "unsupported_backend" };
  if (status === 401 || status === 403)
    return { reason: "backend_configuration" };
  return { reason: "backend_unavailable" };
}

function decodeBatch(batch: Pair[], body: unknown) {
  const parsed = reply.safeParse(body);
  if (!parsed.success) return [];
  const expected = new Set(batch.map((item) => pairKey(item)));
  for (const item of parsed.data.items) {
    // Deleting enforces both request membership and uniqueness.
    if (!expected.delete(pairKey(item))) return [];
  }
  return parsed.data.items.filter(
    (item) =>
      item.status === "unknown" ||
      (item.source_event_id &&
        item.published_at !== undefined &&
        item.first_indexed_at)
  );
}

async function readEvidence(pairs: Pair[], deadline: number) {
  const found = new Map<string, Evidence>();
  const retryable: Pair[][] = [];
  const failed = new Set<Pair[]>();
  let next = 0;
  let issue: RelationshipIssue | undefined;
  let stop = false;

  async function fetchBatch(batch: Pair[]) {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 1) {
      issue = { reason: "verification_incomplete" };
      stop = true;
      return;
    }
    const response = await nostrmashRequest("/api/v1/relationships/batch", {
      method: "POST",
      body: JSON.stringify({ pairs: batch }),
      timeoutMs: Math.min(READ_TIMEOUT_MS, remaining),
    });
    if (stop) return;
    if (performance.now() >= deadline) {
      issue = { reason: "verification_incomplete" };
      stop = true;
    } else if (response?.status === 200) {
      failed.delete(batch);
      for (const item of decodeBatch(batch, response.body))
        found.set(pairKey(item), item);
    } else {
      const problem = backendIssue(response?.status);
      if (problem.reason !== "backend_unavailable") {
        issue = problem;
        stop = true;
        return;
      }
      failed.add(batch);
      return response?.status === undefined || response.status >= 500;
    }
  }

  async function readBatches() {
    while (!stop && next < pairs.length) {
      const batch = pairs.slice(next, next + PAIRS_PER_REQUEST);
      next += batch.length;
      const transientFailure = await fetchBatch(batch);
      if (transientFailure && retryable.length < MAX_IN_FLIGHT)
        retryable.push(batch);
    }
  }

  await Promise.all(
    Array.from(
      {
        length: Math.min(
          MAX_IN_FLIGHT,
          Math.ceil(pairs.length / PAIRS_PER_REQUEST)
        ),
      },
      readBatches
    )
  );
  // Retry only transient failures, once, after all fresh work got a turn.
  // Never resend known results or immediately retry throttling.
  if (!issue && performance.now() < deadline)
    await Promise.all(retryable.map((batch) => fetchBatch(batch)));
  if (!issue && failed.size > 0) issue = { reason: "backend_unavailable" };
  return { found, issue };
}

export class RelationshipEvidencePending extends Error {
  constructor(
    public readonly unknownCount?: number,
    public readonly evaluatedCount?: number,
    public readonly issue?: RelationshipIssue
  ) {
    let message: string;
    switch (issue?.reason) {
      case "candidate_limit":
        message = `Relationship eligibility supports at most ${issue.limit} distinct candidates per decision. Narrow the giveaway scope or recipient list.`;
        break;
      case "roster_limit":
        message = `This audience exceeds the ${issue.limit}-account snapshot limit. Choose a narrower scope or an explicit recipient list.`;
        break;
      case "unsupported_backend":
        message =
          "The configured Nostr backend does not support verified relationship eligibility. Contact your operator to enable the native NostrMash membership service.";
        break;
      case "backend_configuration":
        message =
          "The relationship service did not authorize this request. Contact your operator before finalizing.";
        break;
      case "invalid_owner":
        message = "A valid account pubkey is required to verify relationships.";
        break;
      case "verification_incomplete":
        message =
          "This attempt could not verify the full audience within the decision time limit. Narrow the scope or ask your operator to investigate before finalizing.";
        break;
      case "checkpoint_background":
        message = `Verified relationship evidence for ${(evaluatedCount ?? 0) - (unknownCount ?? 0)} of ${evaluatedCount ?? 0} accounts. Verification continues in the background. Refresh and retry the preview or lock when it is ready.`;
        break;
      case "checkpoint_progress":
        message = `Verified relationship evidence for ${(evaluatedCount ?? 0) - (unknownCount ?? 0)} of ${evaluatedCount ?? 0} accounts. Retry to continue from this checkpoint.`;
        break;
      case "checkpoint_retry_limit":
        message =
          "This check used its full retry budget and some local relationships remain unknown. Narrow the scope or wait for the attempt to expire before starting again.";
        break;
      case "checkpoint_expired":
        message =
          "This eligibility check expired. Retry to start a new check, or narrow the scope if local evidence is still missing.";
        break;
      case "checkpoint_conflict":
        message =
          "The draft changed during eligibility verification. Refresh the draft and retry.";
        break;
      case "mutual_traversal_pending":
        message = `Checked ${evaluatedCount ?? 0} outgoing candidates so far. The mutual audience is still incomplete. Retry to continue.`;
        break;
      case "mutual_owner_changed":
        message =
          "The locally authoritative following list changed. Retry to start a new mutual audience check.";
        break;
      case "backend_rate_limited":
        message =
          "The relationship service is throttling verification. Wait one minute and retry to continue.";
        break;
      case "backend_unavailable":
        message =
          "The relationship service is temporarily unavailable. Retry before finalizing.";
        break;
      default:
        message = unknownCount
          ? `Relationship evidence is pending for ${unknownCount} of ${evaluatedCount ?? unknownCount} accounts. Retry before finalizing.`
          : "The locally indexed audience is incomplete or unavailable. Retry before finalizing.";
    }
    super(message);
    this.name = "RelationshipEvidencePending";
  }
}

const definitiveWitness = pair.extend({
  source_event_id: pubkey,
  status: z.enum(["present", "absent"]),
});
export type FollowWitness = z.infer<typeof definitiveWitness>;
export const MAX_DURABLE_FOLLOW_PAIRS = 4_000;
export const MAX_DURABLE_FOLLOW_STEP = 200;

export function durableFollowVerificationEnabled() {
  return Boolean(env.NOSTRMASH_RELATIONSHIP_WITNESS_TOKEN?.trim());
}

/** Preserve every definitive result from a bounded step, even if another batch
 * failed or the decision budget elapsed. Unknown verdicts never become witnesses. */
export async function readFollowWitnessStep(pairs: Pair[], deadline: number) {
  if (pairs.length > MAX_DURABLE_FOLLOW_STEP)
    throw new Error(
      "Too many directed pairs for one durable relationship step"
    );
  const { found, issue } = await readEvidence(pairs, deadline);
  const witnesses = pairs.flatMap((p) => {
    const item = definitiveWitness.safeParse(found.get(pairKey(p)));
    return item.success ? [item.data] : [];
  });
  return { witnesses, issue };
}

const witnessValidation = z.object({
  checked: z.int().nonnegative(),
  incomplete_reason: z.string().optional(),
  as_of: z.iso.datetime({ offset: true }),
  mismatches: z
    .array(z.object({ index: z.int().nonnegative() }))
    .max(MAX_DURABLE_FOLLOW_PAIRS),
});

export async function revalidateFollowWitnesses(
  witnesses: readonly FollowWitness[],
  deadline: number,
  mutualOwner?: { pubkey: string; event_id: string }
) {
  const token = env.NOSTRMASH_RELATIONSHIP_WITNESS_TOKEN?.trim();
  if (!token)
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "unsupported_backend",
    });
  if (
    (witnesses.length < 1 && !mutualOwner) ||
    witnesses.length >
      (mutualOwner ? MAX_CHECKED_PAIRS : MAX_DURABLE_FOLLOW_PAIRS)
  )
    throw new Error(
      "Expected a bounded nonempty set of relationship witnesses"
    );
  const startedAt = performance.now();
  const remaining = Math.floor(deadline - startedAt);
  if (remaining < 1)
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "verification_incomplete",
    });
  const result = await nostrmashRequest(
    "/api/v1/relationships/witnesses/revalidate",
    {
      method: "POST",
      body: JSON.stringify({
        witnesses,
        ...(mutualOwner ? { mutual_owner: mutualOwner } : {}),
      }),
      timeoutMs: Math.min(READ_TIMEOUT_MS, remaining),
      serviceToken: token,
    }
  );
  if (result?.status === 429 && mutualOwner)
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "backend_rate_limited",
    });
  if (result?.status !== 200)
    throw new RelationshipEvidencePending(
      witnesses.length,
      witnesses.length,
      backendIssue(result?.status)
    );
  const parsed = witnessValidation.safeParse(result.body);
  if (mutualOwner && parsed.success && parsed.data.incomplete_reason) {
    const reason = parsed.data.incomplete_reason;
    throw new RelationshipEvidencePending(
      undefined,
      undefined,
      reason === "candidate_limit"
        ? { reason, limit: MAX_CHECKED_PAIRS }
        : reason === "owner_changed" || reason === "candidate_set_changed"
          ? { reason: "mutual_owner_changed" }
          : { reason: "verification_incomplete" }
    );
  }
  if (
    !parsed.success ||
    parsed.data.incomplete_reason !== undefined ||
    parsed.data.checked !== witnesses.length ||
    parsed.data.mismatches.some(({ index }) => index >= witnesses.length) ||
    new Set(parsed.data.mismatches.map(({ index }) => index)).size !==
      parsed.data.mismatches.length
  )
    throw new RelationshipEvidencePending(witnesses.length, witnesses.length, {
      reason: "verification_incomplete",
    });
  return {
    asOf: parsed.data.as_of,
    startedAt,
    invalidIndices: parsed.data.mismatches.map(({ index }) => index),
  };
}

const mutualCandidatePage = z.object({
  owner_event_id: pubkey.optional(),
  candidates: z.array(evidence).max(PAIRS_PER_REQUEST),
  next_after: pubkey.optional(),
  exhausted: z.boolean(),
  incomplete_reason: z.string().optional(),
});

export async function readMutualCandidatePage(
  owner: string,
  deadline: number,
  ownerEvent?: string,
  after?: string
) {
  const fail = (issue: RelationshipIssue): never => {
    throw new RelationshipEvidencePending(undefined, undefined, issue);
  };
  const token = env.NOSTRMASH_RELATIONSHIP_WITNESS_TOKEN?.trim();
  if (!token) return fail({ reason: "unsupported_backend" });
  const remaining = Math.floor(deadline - performance.now());
  if (remaining < 1) return fail({ reason: "verification_incomplete" });
  const result = await nostrmashRequest(
    "/api/v1/relationships/mutual-candidates",
    {
      method: "POST",
      body: JSON.stringify({
        owner_pubkey: owner,
        owner_event_id: ownerEvent,
        after,
      }),
      timeoutMs: Math.min(READ_TIMEOUT_MS, remaining),
      serviceToken: token,
    }
  );
  if (result?.status === 429) return fail({ reason: "backend_rate_limited" });
  if (result?.status !== 200) return fail(backendIssue(result?.status));
  const parsed = mutualCandidatePage.safeParse(result.body);
  if (!parsed.success) return fail({ reason: "verification_incomplete" });
  const page = parsed.data;
  if (page.incomplete_reason === "candidate_limit")
    return fail({ reason: "candidate_limit", limit: MAX_CHECKED_PAIRS });
  if (page.incomplete_reason === "owner_changed")
    return fail({ reason: "mutual_owner_changed" });
  if (
    page.incomplete_reason ||
    !page.owner_event_id ||
    (ownerEvent && page.owner_event_id !== ownerEvent) ||
    (page.exhausted
      ? page.next_after
      : !page.candidates.length ||
        page.next_after !==
          page.candidates[page.candidates.length - 1]?.follower_pubkey)
  )
    return fail({ reason: "verification_incomplete" });
  let previous = after ?? "";
  for (const candidate of page.candidates) {
    if (
      candidate.followed_pubkey !== owner ||
      candidate.follower_pubkey === owner ||
      candidate.follower_pubkey <= previous ||
      (candidate.status !== "unknown" &&
        !definitiveWitness.safeParse(candidate).success)
    )
      return fail({ reason: "verification_incomplete" });
    previous = candidate.follower_pubkey;
  }
  return { ...page, owner_event_id: page.owner_event_id };
}

/** Read decisions for explicit candidates against an owner. Old current lists
 * remain evidence. Backend availability and local winner conflicts can defer a
 * decision. Reciprocity requires two present directions. */
export async function checkAudienceMembership(
  owner: string,
  candidates: readonly string[],
  direction: "incoming" | "outgoing" | "mutual",
  expectedOwnerEvent?: string
) {
  const keys = [
    ...new Set(candidates.map((candidate) => candidate.toLowerCase())),
  ].filter((candidate) => candidate !== owner);
  const limit = MAX_CHECKED_PAIRS / (direction === "mutual" ? 2 : 1);
  if (keys.length > limit)
    return {
      present: [],
      absent: [],
      unknown: keys,
      issue: { reason: "candidate_limit", limit } as const,
    };
  if (!pubkey.safeParse(owner).success)
    return {
      present: [],
      absent: [],
      unknown: keys,
      issue: { reason: "invalid_owner" } as const,
    };

  const pairs: Pair[] = [];
  for (const candidate of keys) {
    if (!pubkey.safeParse(candidate).success) continue;
    if (direction !== "outgoing")
      pairs.push({ follower_pubkey: candidate, followed_pubkey: owner });
    if (direction !== "incoming")
      pairs.push({ follower_pubkey: owner, followed_pubkey: candidate });
  }
  const { found, issue } = await readEvidence(
    pairs,
    performance.now() + DECISION_DEADLINE_MS
  );
  const ownerVersions = new Set(
    [...found.values()]
      .filter(
        (item) =>
          item.follower_pubkey === owner &&
          item.status !== "unknown" &&
          item.source_event_id
      )
      .map((item) => item.source_event_id)
  );
  const ownerChanged =
    ownerVersions.size > 1 ||
    (expectedOwnerEvent !== undefined &&
      !ownerVersions.has(expectedOwnerEvent));
  const present: string[] = [];
  const absent: string[] = [];
  const unknown: string[] = [];
  const unknownReasons: Record<string, number> = {};
  for (const candidate of keys) {
    const incoming = found.get(
      pairKey({ follower_pubkey: candidate, followed_pubkey: owner })
    );
    const outgoing = found.get(
      pairKey({ follower_pubkey: owner, followed_pubkey: candidate })
    );
    const needed =
      direction === "mutual"
        ? [incoming, outgoing]
        : [direction === "incoming" ? incoming : outgoing];
    if (!ownerChanged && needed.some((item) => item?.status === "absent")) {
      absent.push(candidate);
    } else if (
      !ownerChanged &&
      needed.every((item) => item?.status === "present")
    ) {
      present.push(candidate);
    } else {
      unknown.push(candidate);
      const reason = ownerChanged
        ? "winner_conflict"
        : (needed.find((item) => item?.status === "unknown")?.reason ??
          issue?.reason ??
          "read_or_budget_unavailable");
      unknownReasons[reason] = (unknownReasons[reason] ?? 0) + 1;
    }
  }
  if (unknown.length > 0) {
    logWarning("Social graph membership evidence pending", {
      direction,
      evaluatedCount: keys.length,
      unknownCount: unknown.length,
      unknownReasons,
    });
  }
  return {
    present,
    absent,
    unknown,
    ...(unknown.length && issue ? { issue } : {}),
  };
}

const cursor = z.string().min(1).max(500).optional();
const completeness = {
  coverage: z.literal("locally_indexed").optional(),
  consistency: z.enum(["eventual", "snapshot"]),
  complete: z.boolean().optional(),
  next_cursor: cursor,
  evidence: z.enum(["projected_edges", "verified_relationships"]).optional(),
  incomplete_reason: z
    .enum(["roster_limit", "relationship_evidence_pending"])
    .optional(),
};
const followerPage = z.object({
  ...completeness,
  items: z.array(z.object({ follower_pubkey: pubkey })).max(1_000),
});
const mutualPage = z.object({
  ...completeness,
  pubkeys: z.array(pubkey).max(1_000),
});
const kind3 = z.object({
  event: z.object({
    id: pubkey,
    pubkey,
    kind: z.literal(3),
    tags: z.array(z.array(z.string())),
  }),
});

export interface LocalAudienceRoster {
  pubkeys: string[];
  complete: boolean;
  consistency: "snapshot" | "rolling";
  coverage: "locally_indexed";
  evidence?: "projected_edges" | "verified_relationships";
  sourceEventId?: string;
  issue?: RelationshipIssue;
}

async function readOwnerEvidence(owner: string, deadline: number) {
  // Select a distinct key so even an empty list has a directional probe.
  const target = owner === "0".repeat(64) ? "1".repeat(64) : "0".repeat(64);
  const check = { follower_pubkey: owner, followed_pubkey: target };
  const { found, issue } = await readEvidence([check], deadline);
  return { checked: found.get(pairKey(check)), issue };
}

async function readFollowingRoster(
  owner: string,
  deadline: number
): Promise<LocalAudienceRoster> {
  const coverage = "locally_indexed";
  const consistency = "snapshot";
  const pubkeys = new Set<string>();
  const list = await nostrmashRequest(
    `/api/v1/replaceable?pubkey=${owner}&kind=3&identifier=`,
    { timeoutMs: READ_TIMEOUT_MS }
  );
  const parsed = kind3.safeParse(list?.body);
  if (
    list?.status !== 200 ||
    !parsed.success ||
    parsed.data.event.pubkey !== owner
  )
    return { pubkeys: [], complete: false, coverage, consistency };
  const contact = parsed.data.event;
  // Check that the signed payload still names the projected local winner.
  const { checked, issue } = await readOwnerEvidence(owner, deadline);
  const complete =
    checked !== undefined &&
    checked.status !== "unknown" &&
    checked.source_event_id === contact.id;
  for (const [name, target] of contact.tags) {
    if (
      name === "p" &&
      target !== owner &&
      pubkey.safeParse(target).success &&
      target
    )
      pubkeys.add(target);
  }
  return {
    pubkeys: [...pubkeys].slice(0, MAX_ROSTER_SIZE),
    complete: complete && pubkeys.size <= MAX_ROSTER_SIZE,
    coverage,
    consistency,
    ...(complete ? { sourceEventId: contact.id } : {}),
    ...(complete && pubkeys.size > MAX_ROSTER_SIZE
      ? { issue: { reason: "roster_limit", limit: MAX_ROSTER_SIZE } }
      : issue
        ? { issue }
        : {}),
  };
}

async function readAudiencePage(
  owner: string,
  endpoint: "followers" | "mutual-follows",
  mode: "snapshot" | "preview",
  after: string | undefined,
  timeoutMs: number
) {
  const params = new URLSearchParams(
    mode === "snapshot" ? { snapshot: "true" } : { limit: "100" }
  );
  if (after) params.set("cursor", after);
  const response = await nostrmashRequest(
    `/api/v1/users/${owner}/${endpoint}?${params}`,
    { timeoutMs }
  );
  if (response?.status !== 200)
    return { issue: backendIssue(response?.status) };
  const parsed =
    endpoint === "followers"
      ? followerPage.safeParse(response.body)
      : mutualPage.safeParse(response.body);
  if (!parsed.success) return null;
  const data = parsed.data;
  const candidates =
    "items" in data
      ? data.items.map((row) => row.follower_pubkey)
      : data.pubkeys;
  if (mode === "preview" && candidates.length > 100) return null;
  return { page: { ...data, candidates } };
}

async function readAudienceSnapshot(
  owner: string,
  endpoint: "followers" | "mutual-follows"
): Promise<LocalAudienceRoster> {
  const result = await readAudiencePage(
    owner,
    endpoint,
    "snapshot",
    undefined,
    READ_TIMEOUT_MS
  );
  const coverage = "locally_indexed";
  const consistency = "snapshot";
  const page = result?.page;
  if (!page)
    return {
      pubkeys: [],
      complete: false,
      coverage,
      consistency,
      issue: result?.issue,
    };
  const expectedEvidence =
    endpoint === "mutual-follows"
      ? "verified_relationships"
      : "projected_edges";
  const issue: RelationshipIssue | undefined =
    page.consistency === "snapshot" && page.evidence !== expectedEvidence
      ? { reason: "unsupported_backend" }
      : page.incomplete_reason === "roster_limit"
        ? { reason: "roster_limit", limit: MAX_ROSTER_SIZE }
        : undefined;
  return {
    pubkeys: [...new Set(page.candidates)].filter(
      (candidate) => candidate !== owner
    ),
    complete:
      page.coverage === coverage &&
      page.consistency === "snapshot" &&
      page.complete === true &&
      page.evidence === expectedEvidence &&
      !page.incomplete_reason &&
      !page.next_cursor &&
      !issue,
    coverage,
    consistency,
    ...(page.evidence ? { evidence: page.evidence } : {}),
    ...(issue ? { issue } : {}),
  };
}

export async function readLocalAudienceRoster(
  owner: string,
  direction: "followers" | "mutuals" | "following",
  mode: "snapshot" | "preview"
): Promise<LocalAudienceRoster> {
  const pubkeys = new Set<string>();
  const coverage = "locally_indexed";
  const deadline = performance.now() + DECISION_DEADLINE_MS;
  const consistency =
    mode === "snapshot" || direction === "following" ? "snapshot" : "rolling";
  if (!pubkey.safeParse(owner).success)
    return { pubkeys: [], complete: false, coverage, consistency };

  if (direction === "following") return readFollowingRoster(owner, deadline);

  const endpoint = direction === "followers" ? "followers" : "mutual-follows";
  if (mode === "snapshot") return readAudienceSnapshot(owner, endpoint);

  if (direction === "mutuals") {
    // A missing owner's list cannot establish an empty reciprocal roster.
    const { checked, issue } = await readOwnerEvidence(owner, deadline);
    if (!checked || checked.status === "unknown")
      return { pubkeys: [], complete: false, coverage, consistency, issue };
  }

  const visited = new Set<string>();
  let next: string | undefined;
  let complete = false;
  let issue: RelationshipIssue | undefined;
  for (let i = 0; i < 10; i += 1) {
    const timeoutMs = Math.min(
      READ_TIMEOUT_MS,
      Math.floor(deadline - performance.now())
    );
    if (timeoutMs < 1) {
      issue = { reason: "verification_incomplete" };
      break;
    }
    const result = await readAudiencePage(
      owner,
      endpoint,
      mode,
      next,
      timeoutMs
    );
    if (!result?.page) {
      issue = result?.issue;
      break;
    }
    const data = result.page;
    for (const candidate of data.candidates)
      if (candidate !== owner) pubkeys.add(candidate);
    if (!data.next_cursor) {
      complete = true;
      break;
    }
    if (visited.has(data.next_cursor)) break;
    visited.add(data.next_cursor);
    next = data.next_cursor;
  }

  return {
    pubkeys: [...pubkeys],
    complete,
    consistency,
    coverage,
    ...(issue ? { issue } : {}),
  };
}
