import { randomUUID } from "node:crypto";

import { z } from "zod";

import {
  MAX_CHECKED_PAIRS,
  MAX_DURABLE_FOLLOW_STEP,
  readFollowWitnessStep,
  readMutualCandidatePage,
  RelationshipEvidencePending,
  revalidateFollowWitnesses,
  type FollowWitness,
  type RelationshipIssue,
} from "~/features/nostr/relationship-evidence.server";

import {
  readBroadcastAudienceCheckpoint,
  saveBroadcastAudienceCheckpoint,
  type BroadcastDraftRevision,
} from "./broadcast-audience-checkpoint-data.server";

const checkpointTtlMs = 30 * 60_000;
const decisionBudgetMs = 8_000;
const maxPagesPerAttempt = 4;
const maxStalledAttempts = 3;
const key = z.string().regex(/^[0-9a-f]{64}$/);
const revisionSchema = z.object({ revision: z.string() });
const schema = revisionSchema.extend({
  kind: z.literal("mutual-v1"),
  owner: key,
  ownerEvent: key.optional(),
  nextAfter: key.optional(),
  exhausted: z.boolean(),
  expiresAt: z.int(),
  stalledAttempts: z.int().min(0).max(maxStalledAttempts),
  retryIndex: z.int().min(0).max(MAX_CHECKED_PAIRS),
  entries: z
    .array(
      z.tuple([key, z.tuple([key, z.enum(["present", "absent"])]).nullable()])
    )
    .max(MAX_CHECKED_PAIRS),
});
type State = z.infer<typeof schema>;

function pending(
  issue: RelationshipIssue,
  unknown?: number,
  checked?: number
): never {
  throw new RelationshipEvidencePending(unknown, checked, issue);
}

async function advancePages(state: State, deadline: number) {
  let pages = 0;
  try {
    while (
      !state.exhausted &&
      pages < maxPagesPerAttempt &&
      performance.now() < deadline
    ) {
      const page = await readMutualCandidatePage(
        state.owner,
        deadline,
        state.ownerEvent,
        state.nextAfter
      );
      if (state.entries.length + page.candidates.length > MAX_CHECKED_PAIRS)
        return pending({ reason: "candidate_limit", limit: MAX_CHECKED_PAIRS });
      state.ownerEvent = page.owner_event_id;
      state.nextAfter = page.next_after;
      state.exhausted = page.exhausted;
      for (const candidate of page.candidates) {
        state.entries.push([
          candidate.follower_pubkey,
          candidate.status === "unknown" || !candidate.source_event_id
            ? null
            : [candidate.source_event_id, candidate.status],
        ]);
      }
      pages++;
    }
  } catch (error) {
    if (!(error instanceof RelationshipEvidencePending)) throw error;
    return { progress: pages > 0, issue: error.issue };
  }
  return { progress: pages > 0 };
}

async function retryPendingWitnesses(state: State, deadline: number) {
  const positions = new Map<string, number>();
  const { entries } = state;
  for (
    let visited = 0;
    visited < entries.length && positions.size < MAX_DURABLE_FOLLOW_STEP;
    visited++
  ) {
    const position = state.retryIndex % entries.length;
    state.retryIndex = (position + 1) % entries.length;
    const entry = entries[position]!;
    if (entry[1] === null) positions.set(entry[0], position);
  }
  if (!positions.size) return { progress: false };
  const checked = await readFollowWitnessStep(
    [...positions.keys()].map((follower) => ({
      follower_pubkey: follower,
      followed_pubkey: state.owner,
    })),
    deadline
  );
  for (const witness of checked.witnesses) {
    const position = positions.get(witness.follower_pubkey);
    if (position === undefined) continue;
    state.entries[position]![1] = [witness.source_event_id, witness.status];
  }
  return { progress: checked.witnesses.length > 0, issue: checked.issue };
}

/** A bounded draft checkpoint owns traversal and provisional inbound evidence.
 * No traversal page or partial witness set can authorize a dispatch. */
export async function verifyMutualBroadcastAudience(
  draft: BroadcastDraftRevision,
  owner: string
) {
  if (!key.safeParse(owner).success)
    return pending({ reason: "invalid_owner" });
  const deadline = performance.now() + decisionBudgetMs;
  const row = await readBroadcastAudienceCheckpoint(draft, "MUTUALS");
  if (!row) return pending({ reason: "checkpoint_conflict" });
  let revision = revisionSchema.safeParse(row.checkpoint).data?.revision ?? "";
  async function save(next: State | null) {
    const updated = next ? { ...next, revision: randomUUID() } : null;
    if (
      !(await saveBroadcastAudienceCheckpoint(
        draft,
        revision,
        updated,
        "MUTUALS"
      ))
    )
      return pending({ reason: "checkpoint_conflict" });
    revision = updated?.revision ?? "";
  }
  const previous = schema.safeParse(row.checkpoint).data;
  if (previous?.owner === owner && previous.expiresAt <= Date.now()) {
    await save(null);
    return pending({ reason: "checkpoint_expired" });
  }
  const state: State =
    previous?.owner === owner
      ? previous
      : {
          revision: "",
          kind: "mutual-v1",
          owner,
          exhausted: false,
          expiresAt: Date.now() + checkpointTtlMs,
          stalledAttempts: 0,
          retryIndex: 0,
          entries: [],
        };
  if (state.stalledAttempts >= maxStalledAttempts)
    return pending({ reason: "checkpoint_retry_limit" });

  const { progress, issue } = state.exhausted
    ? await retryPendingWitnesses(state, deadline)
    : await advancePages(state, deadline);
  switch (issue?.reason) {
    case "mutual_owner_changed":
    case "candidate_limit":
      if (row.checkpoint !== null) await save(null);
      return pending(issue);
    case "unsupported_backend":
    case "backend_configuration":
      return pending(issue);
  }
  const unresolved = state.entries.filter((entry) => entry[1] === null).length;
  if (!state.exhausted || unresolved || !state.ownerEvent) {
    if (progress) state.stalledAttempts = 0;
    // Throttling has a cooldown and is bounded by draft expiry. A 429 must
    // not use three stalled retries during the same backend rate window.
    else if (issue?.reason !== "backend_rate_limited") state.stalledAttempts++;
    await save(state);
    return pending(
      issue ?? {
        reason: state.exhausted
          ? "checkpoint_progress"
          : "mutual_traversal_pending",
      },
      unresolved,
      state.entries.length
    );
  }

  // Preserve all completed work even if this budget expires before the
  // final RPC. The next attempt validates the saved set in one snapshot.
  if (progress) await save(state);
  return confirmMutualDecision(state, state.ownerEvent, deadline, save);
}

async function confirmMutualDecision(
  state: State,
  ownerEvent: string,
  deadline: number,
  save: (state: State | null) => Promise<void>
) {
  const witnesses: FollowWitness[] = state.entries.map(([follower, proof]) => {
    if (!proof) throw new Error("Missing mutual audience witness");
    return {
      follower_pubkey: follower,
      followed_pubkey: state.owner,
      source_event_id: proof[0],
      status: proof[1],
    };
  });
  let validation: Awaited<ReturnType<typeof revalidateFollowWitnesses>>;
  try {
    validation = await revalidateFollowWitnesses(witnesses, deadline, {
      pubkey: state.owner,
      event_id: ownerEvent,
    });
  } catch (error) {
    if (
      error instanceof RelationshipEvidencePending &&
      error.issue?.reason === "mutual_owner_changed"
    )
      await save(null);
    throw error;
  }
  if (validation.invalidIndices.length) {
    state.retryIndex = validation.invalidIndices[0]!;
    for (const index of validation.invalidIndices)
      state.entries[index]![1] = null;
    await save(state);
    return pending(
      { reason: "checkpoint_progress" },
      validation.invalidIndices.length,
      state.entries.length
    );
  }
  if (state.expiresAt <= Date.now()) {
    await save(null);
    return pending({ reason: "checkpoint_expired" });
  }
  return {
    pubkeys: witnesses
      .filter(({ status }) => status === "present")
      .map(({ follower_pubkey }) => follower_pubkey),
    evaluatedCount: witnesses.length,
    decision: { asOf: validation.asOf, startedAt: validation.startedAt },
  };
}
