import { createHash, randomUUID } from "node:crypto";

import { z } from "zod";

import {
  MAX_CHECKED_PAIRS,
  MAX_DURABLE_FOLLOW_STEP,
  readFollowWitnessStep,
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
const maxStalledAttempts = 3;
export const broadcastAudienceDecisionLeaseMs = 5_000;

const hexKey = z.string().regex(/^[0-9a-f]{64}$/);
const revisionSchema = z.object({ revision: z.string() });
const checkpointSchema = revisionSchema.extend({
  candidateHash: hexKey,
  expiresAt: z.int(),
  next: z.int().min(0).max(MAX_CHECKED_PAIRS),
  stalledAttempts: z.int().min(0).max(maxStalledAttempts),
  evidence: z
    .array(z.tuple([hexKey, z.enum(["present", "absent"])]).nullable())
    .max(MAX_CHECKED_PAIRS),
});

type Checkpoint = z.infer<typeof checkpointSchema>;

async function collectWitnesses(
  state: Checkpoint,
  owner: string,
  keys: string[],
  deadline: number
) {
  let issue: RelationshipIssue | undefined;
  let found = 0;
  let scanned = 0;
  // Consider each candidate at most once in this invocation. An unresolved
  // prefix remains on the next pass without blocking later candidates.
  while (scanned < keys.length && performance.now() < deadline) {
    const positions = new Map<string, number>();
    while (scanned < keys.length && positions.size < MAX_DURABLE_FOLLOW_STEP) {
      const position = state.next % keys.length;
      state.next = (position + 1) % keys.length;
      scanned++;
      if (state.evidence[position] === null)
        positions.set(keys[position]!, position);
    }
    if (!positions.size) break;
    const checked = await readFollowWitnessStep(
      [...positions.keys()].map((key) => ({
        follower_pubkey: key,
        followed_pubkey: owner,
      })),
      deadline
    );
    for (const witness of checked.witnesses) {
      const position = positions.get(witness.follower_pubkey);
      if (position === undefined) continue;
      state.evidence[position] = [witness.source_event_id, witness.status];
      found++;
    }
    issue = checked.issue;
    if (issue) break;
  }
  return { found, issue };
}

/** Prepare and revalidate one explicit incoming audience. The foreground
 * action still owns the draft revision, suppression rules and signed send. */
export async function verifyCustomBroadcastAudience(
  draft: BroadcastDraftRevision,
  owner: string,
  candidates: readonly string[]
) {
  const deadline = performance.now() + decisionBudgetMs;
  const inputOrder = [...new Set(candidates)].filter((key) => key !== owner);
  if (inputOrder.length > MAX_CHECKED_PAIRS)
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "candidate_limit",
      limit: MAX_CHECKED_PAIRS,
    });
  if (!hexKey.safeParse(owner).success)
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "invalid_owner",
    });
  if (inputOrder.length === 0) return { present: [], absent: [], unknown: [] };

  const keys = [...inputOrder].sort();
  const candidateHash = createHash("sha256")
    .update(
      JSON.stringify([
        "custom-broadcast-recipient-follows-owner-v1",
        owner,
        keys,
      ])
    )
    .digest("hex");
  const row = await readBroadcastAudienceCheckpoint(draft);
  const conflict = () =>
    new RelationshipEvidencePending(undefined, undefined, {
      reason: "checkpoint_conflict",
    });
  if (!row) throw conflict();
  const previous = checkpointSchema.safeParse(row.checkpoint).data;
  let revision = revisionSchema.safeParse(row.checkpoint).data?.revision ?? "";
  async function save(next: Checkpoint | null) {
    const updated = next ? { ...next, revision: randomUUID() } : null;
    if (!(await saveBroadcastAudienceCheckpoint(draft, revision, updated)))
      throw conflict();
    revision = updated?.revision ?? "";
  }
  if (
    previous?.candidateHash === candidateHash &&
    previous.expiresAt <= Date.now()
  ) {
    await save(null);
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "checkpoint_expired",
    });
  }
  const state: Checkpoint =
    previous?.candidateHash === candidateHash &&
    previous.evidence.length === keys.length
      ? previous
      : {
          revision: "",
          candidateHash,
          expiresAt: Date.now() + checkpointTtlMs,
          next: 0,
          stalledAttempts: 0,
          evidence: keys.map(() => null),
        };

  if (state.evidence.includes(null)) {
    if (state.stalledAttempts >= maxStalledAttempts)
      throw new RelationshipEvidencePending(undefined, undefined, {
        reason: "checkpoint_retry_limit",
      });
    const { found, issue } = await collectWitnesses(
      state,
      owner,
      keys,
      deadline
    );
    state.stalledAttempts = found ? 0 : state.stalledAttempts + 1;
    await save(state);
    const pending = state.evidence.filter((value) => value === null).length;
    if (pending)
      throw new RelationshipEvidencePending(
        pending,
        keys.length,
        issue?.reason === "unsupported_backend" ||
          issue?.reason === "backend_configuration" ||
          (issue?.reason === "backend_unavailable" && !found)
          ? issue
          : { reason: "checkpoint_progress" }
      );
  }
  const witnesses: FollowWitness[] = keys.map((key, index) => {
    const evidence = state.evidence[index];
    if (!evidence) throw new Error("Missing custom audience witness");
    return {
      follower_pubkey: key,
      followed_pubkey: owner,
      source_event_id: evidence[0],
      status: evidence[1],
    };
  });
  const validation = await revalidateFollowWitnesses(witnesses, deadline);
  if (validation.invalidIndices.length) {
    for (const index of validation.invalidIndices) state.evidence[index] = null;
    state.next = validation.invalidIndices[0]!;
    await save(state);
    throw new RelationshipEvidencePending(
      validation.invalidIndices.length,
      keys.length,
      { reason: "checkpoint_progress" }
    );
  }
  if (state.expiresAt <= Date.now())
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "checkpoint_expired",
    });

  const present = new Set(
    witnesses
      .filter(({ status }) => status === "present")
      .map(({ follower_pubkey }) => follower_pubkey)
  );
  return {
    present: inputOrder.filter((key) => present.has(key)),
    absent: inputOrder.filter((key) => !present.has(key)),
    unknown: [],
    decision: { asOf: validation.asOf, startedAt: validation.startedAt },
  };
}
