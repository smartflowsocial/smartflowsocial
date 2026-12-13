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
  readGiveawayRelationshipCheckpoint,
  saveGiveawayRelationshipCheckpoint,
} from "./repositories/giveaway-actions-data.server";

const hexKey = z.string().regex(/^[0-9a-f]{64}$/);
const checkpointSchema = z.object({
  revision: z.uuid(),
  candidateHash: hexKey,
  expiresAt: z.number().int(),
  next: z.number().int().min(0).max(MAX_DURABLE_FOLLOW_PAIRS),
  evidence: z
    .array(z.tuple([hexKey, z.enum(["present", "absent"])]).nullable())
    .max(MAX_DURABLE_FOLLOW_PAIRS),
});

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
  candidates: readonly string[]
): Promise<GiveawayRelationshipDecision> {
  const deadline = performance.now() + decisionBudgetMs;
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

  const candidateHash = createHash("sha256")
    .update(
      JSON.stringify(["giveaway-participant-follows-organizer-v1", owner, keys])
    )
    .digest("hex");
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
  async function save(checkpoint: z.infer<typeof checkpointSchema> | null) {
    if (!(await saveGiveawayRelationshipCheckpoint(g, revision, checkpoint)))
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
  const state =
    previous?.candidateHash === candidateHash &&
    previous.evidence.length === keys.length
      ? { ...previous, revision: randomUUID() }
      : {
          revision: randomUUID(),
          candidateHash,
          expiresAt: Date.now() + checkpointTtlMs,
          next: 0,
          evidence: Array.from({ length: keys.length }, () => null) as z.infer<
            typeof checkpointSchema
          >["evidence"],
        };

  // Rotate across all unresolved inputs even if responses time out. Later
  // retries return to earlier unresolved inputs after considering the rest.
  const positions: number[] = [];
  for (
    let i = 0;
    i < keys.length && positions.length < MAX_DURABLE_FOLLOW_STEP;
    i++
  ) {
    const position = (state.next + i) % keys.length;
    if (state.evidence[position] === null) positions.push(position);
  }
  if (positions.length > 0) {
    const pair = (key: string) => ({
      follower_pubkey: key,
      followed_pubkey: owner,
    });
    const checked = await readFollowWitnessStep(
      positions.map((index) => pair(keys[index]!)),
      deadline
    );
    const found = new Map(
      checked.witnesses.map((item) => [item.follower_pubkey, item])
    );
    for (const i of positions) {
      const item = found.get(keys[i]!);
      if (item) state.evidence[i] = [item.source_event_id, item.status];
    }
    state.next = (positions[positions.length - 1]! + 1) % keys.length;
    await save(state);
    const unresolved = state.evidence.filter((value) => value === null).length;
    if (unresolved > 0)
      throw new RelationshipEvidencePending(
        unresolved,
        keys.length,
        checked.issue?.reason === "verification_incomplete" || !checked.issue
          ? { reason: "checkpoint_progress" }
          : checked.issue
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
    if (!(await saveGiveawayRelationshipCheckpoint(g, expectedRevision, state)))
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
