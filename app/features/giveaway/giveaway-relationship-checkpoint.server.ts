import { createHash, randomUUID } from "node:crypto";

import { z } from "zod";

import {
  type FollowWitness,
  MAX_DURABLE_FOLLOW_PAIRS,
  MAX_DURABLE_FOLLOW_STEP,
  readFollowWitnessStep,
  RelationshipEvidencePending,
  revalidateFollowWitnesses,
} from "~/features/nostr/relationship-evidence.server";

import type { Giveaway } from "./data/giveaway-prisma-types.server";
import {
  findGiveawayForRelationshipWork,
  readGiveawayRelationshipCheckpoint,
  saveGiveawayRelationshipCheckpoint,
} from "./repositories/giveaway-actions-data.server";

const maxBackgroundSteps = 28;
const hexKey = z.string().regex(/^[0-9a-f]{64}$/);
const checkpointSchema = z.object({
  revision: z.uuid(),
  candidateHash: hexKey,
  expiresAt: z.number().int(),
  next: z.number().int().min(0).max(MAX_DURABLE_FOLLOW_PAIRS),
  evidence: z
    .array(z.tuple([hexKey, z.enum(["present", "absent"])]).nullable())
    .max(MAX_DURABLE_FOLLOW_PAIRS),
  background: z
    .object({
      owner: hexKey,
      candidates: z.array(hexKey).max(MAX_DURABLE_FOLLOW_PAIRS),
      workflowRevision: z.iso.datetime({ offset: true }),
      stepsRemaining: z.number().int().min(0).max(maxBackgroundSteps),
      terminal: z
        .enum([
          "unsupported_backend",
          "backend_configuration",
          "checkpoint_retry_limit",
        ])
        .optional(),
    })
    .optional(),
});

type Checkpoint = z.infer<typeof checkpointSchema>;
const progressDelayMs = 5_000;
const stalledDelayMs = 30_000;

const checkpointTtlMs = 30 * 60 * 1000;
const decisionBudgetMs = 8_000;
export const giveawayDecisionLeaseMs = 5_000;

export interface GiveawayRelationshipDecision {
  candidateHash: string;
  asOf: string | null;
  startedAt: number;
  followers: ReadonlySet<string>;
}

export async function verifyGiveawayParticipants(
  g: Pick<Giveaway, "id" | "userId" | "updatedAt" | "status">,
  owner: string,
  candidates: readonly string[],
  options?: { background?: boolean }
): Promise<GiveawayRelationshipDecision> {
  const deadline = performance.now() + decisionBudgetMs;
  const keys = normalizeCandidates(owner, candidates);
  const candidateHash = hashCandidates(owner, keys);
  if (keys.length === 0)
    return {
      candidateHash,
      asOf: null,
      startedAt: performance.now(),
      followers: new Set(),
    };

  const row = await readGiveawayRelationshipCheckpoint(g);
  if (!row)
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "checkpoint_conflict",
    });
  const previous = checkpointSchema.safeParse(row.checkpoint).data;
  const revision =
    z.object({ revision: z.string() }).safeParse(row.checkpoint).data
      ?.revision ?? "";
  async function save(checkpoint: Checkpoint | null, schedule = false) {
    if (
      !(await saveGiveawayRelationshipCheckpoint(g, revision, checkpoint, {
        schedule,
      }))
    )
      throw new RelationshipEvidencePending(undefined, undefined, {
        reason: "checkpoint_conflict",
      });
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
      ? { ...previous, revision: randomUUID() }
      : {
          revision: randomUUID(),
          candidateHash,
          expiresAt: Date.now() + checkpointTtlMs,
          next: 0,
          evidence: Array.from({ length: keys.length }, () => null),
        };

  const positions = unresolvedPositions(state);
  const useBackground = Boolean(
    options?.background && keys.length > MAX_DURABLE_FOLLOW_STEP
  );
  if (positions.length > 0 && useBackground) {
    const current =
      state.background?.workflowRevision === g.updatedAt.toISOString();
    if (!current) {
      setBackground(state, g.updatedAt, owner, keys);
      await save(state, !state.background?.terminal);
    }
    throw new RelationshipEvidencePending(
      state.evidence.filter((value) => value === null).length,
      keys.length,
      {
        reason:
          current && row.jobStopped
            ? "checkpoint_retry_limit"
            : (state.background?.terminal ?? "checkpoint_background"),
      }
    );
  }
  if (positions.length > 0) {
    const { issue } = await readStep(state, owner, keys, positions, deadline);
    await save(state);
    const unresolved = state.evidence.filter((value) => value === null).length;
    if (unresolved > 0)
      throw new RelationshipEvidencePending(
        unresolved,
        keys.length,
        issue?.reason === "verification_incomplete" || !issue
          ? { reason: "checkpoint_progress" }
          : issue
      );
  }

  const witnesses: FollowWitness[] = keys.map((key, index) => {
    const evidence = state.evidence[index];
    if (!evidence) throw new Error("Missing durable relationship witness");
    return {
      follower_pubkey: key,
      followed_pubkey: owner,
      source_event_id: evidence[0],
      status: evidence[1],
    };
  });
  const validation = await revalidateFollowWitnesses(witnesses, deadline);
  if (validation.invalidIndices.length > 0) {
    for (const i of validation.invalidIndices) state.evidence[i] = null;
    // The full checkpoint was saved already if this request read fresh data.
    const expectedRevision = positions.length > 0 ? state.revision : revision;
    state.revision = randomUUID();
    state.next = validation.invalidIndices[0]!;
    if (useBackground) setBackground(state, g.updatedAt, owner, keys);
    if (
      !(await saveGiveawayRelationshipCheckpoint(g, expectedRevision, state, {
        schedule: useBackground && !state.background?.terminal,
      }))
    )
      throw new RelationshipEvidencePending(undefined, undefined, {
        reason: "checkpoint_conflict",
      });
    throw new RelationshipEvidencePending(
      validation.invalidIndices.length,
      keys.length
    );
  }
  if (state.expiresAt <= Date.now())
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "checkpoint_expired",
    });

  return {
    candidateHash,
    asOf: validation.asOf,
    startedAt: validation.startedAt,
    followers: new Set(
      witnesses
        .filter(({ status }) => status === "present")
        .map((w) => w.follower_pubkey)
    ),
  };
}

function normalizeCandidates(owner: string, candidates: readonly string[]) {
  const keys = [...new Set(candidates.map((key) => key.toLowerCase()))]
    .filter((key) => key !== owner)
    .sort();
  if (keys.length > MAX_DURABLE_FOLLOW_PAIRS)
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "candidate_limit",
      limit: MAX_DURABLE_FOLLOW_PAIRS,
    });
  if (!hexKey.safeParse(owner).success)
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "invalid_owner",
    });
  if (keys.some((key) => !hexKey.safeParse(key).success))
    throw new RelationshipEvidencePending(undefined, undefined, {
      reason: "verification_incomplete",
    });

  return keys;
}

function hashCandidates(owner: string, keys: readonly string[]) {
  return createHash("sha256")
    .update(
      JSON.stringify(["giveaway-participant-follows-organizer-v1", owner, keys])
    )
    .digest("hex");
}

function setBackground(
  state: Checkpoint,
  workflowUpdatedAt: Date,
  owner: string,
  candidates: string[]
) {
  state.background = {
    owner,
    candidates,
    workflowRevision: workflowUpdatedAt.toISOString(),
    stepsRemaining: state.background?.stepsRemaining ?? maxBackgroundSteps,
    terminal: state.background?.terminal,
  };
}

function unresolvedPositions(state: Checkpoint) {
  // Rotate past unresolved inputs that timed out. The next step reaches
  // different candidates before returning to the earlier failures.
  const length = state.evidence.length;
  const positions: number[] = [];
  for (
    let i = 0;
    i < length && positions.length < MAX_DURABLE_FOLLOW_STEP;
    i++
  ) {
    const position = (state.next + i) % length;
    if (state.evidence[position] === null) positions.push(position);
  }
  return positions;
}

async function readStep(
  state: Checkpoint,
  owner: string,
  keys: readonly string[],
  positions: number[],
  deadline: number
) {
  const checked = await readFollowWitnessStep(
    positions.map((index) => ({
      follower_pubkey: keys[index]!,
      followed_pubkey: owner,
    })),
    deadline
  );
  const found = new Map(
    checked.witnesses.map((item) => [item.follower_pubkey, item])
  );
  for (const index of positions) {
    const item = found.get(keys[index]!);
    if (item) state.evidence[index] = [item.source_event_id, item.status];
  }
  state.next = (positions[positions.length - 1]! + 1) % keys.length;
  return { issue: checked.issue, newlyVerified: found.size };
}

/** A worker step can only advance server-owned evidence. The foreground
 * action reconstructs the candidate set and revalidates it before any lock. */
export async function advanceGiveawayRelationshipCheckpoint(
  giveawayId: string,
  claim: { eventId: string; lockId: string }
) {
  const g = await findGiveawayForRelationshipWork(giveawayId);
  if (!g || (g.status !== "DRAFT" && g.status !== "PREVIEWED")) return null;
  const row = await readGiveawayRelationshipCheckpoint(g);
  const state = checkpointSchema.safeParse(row?.checkpoint).data;
  const work = state?.background;
  if (
    !state ||
    !work ||
    work.terminal ||
    state.expiresAt <= Date.now() ||
    work.workflowRevision !== g.updatedAt.toISOString() ||
    work.candidates.length !== state.evidence.length ||
    hashCandidates(work.owner, work.candidates) !== state.candidateHash
  )
    return null;
  const positions = unresolvedPositions(state);
  if (positions.length === 0) return null;

  const expectedRevision = state.revision;
  const result = await readStep(
    state,
    work.owner,
    work.candidates,
    positions,
    performance.now() + decisionBudgetMs
  );
  work.stepsRemaining = Math.max(0, work.stepsRemaining - 1);
  const pending = state.evidence.includes(null);
  const issue = result.issue?.reason;
  if (issue === "unsupported_backend" || issue === "backend_configuration")
    work.terminal = issue;
  if (pending && !work.terminal && work.stepsRemaining === 0)
    work.terminal = "checkpoint_retry_limit";
  state.revision = randomUUID();
  if (
    !(await saveGiveawayRelationshipCheckpoint(g, expectedRevision, state, {
      claim,
    }))
  )
    return null;
  if (!pending || work.terminal) return null;
  return new Date(
    Math.min(
      state.expiresAt,
      Date.now() + (result.newlyVerified > 0 ? progressDelayMs : stalledDelayMs)
    )
  );
}
