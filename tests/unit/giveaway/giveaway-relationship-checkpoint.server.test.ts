import { beforeEach, describe, expect, it, vi } from "vitest";

interface StoredFixture {
  revision: string;
  expiresAt: number;
}

const repo = vi.hoisted(() => ({
  findGiveawayForRelationshipWork: vi.fn(),
  readGiveawayRelationshipCheckpoint: vi.fn(),
  saveGiveawayRelationshipCheckpoint:
    vi.fn<
      (
        g: unknown,
        revision: string,
        checkpoint: StoredFixture | null
      ) => Promise<boolean>
    >(),
}));
const wire = vi.hoisted(() => ({
  readFollowWitnessStep: vi.fn<typeof readFollowWitnessStep>(),
  revalidateFollowWitnesses: vi.fn(),
}));

vi.mock(
  "~/features/giveaway/repositories/giveaway-actions-data.server",
  () => repo
);
vi.mock(
  import("~/features/nostr/relationship-evidence.server"),
  async (original) => ({ ...(await original()), ...wire })
);

import {
  advanceGiveawayRelationshipCheckpoint,
  verifyGiveawayParticipants,
} from "~/features/giveaway/giveaway-relationship-checkpoint.server";
import type {
  FollowWitness,
  readFollowWitnessStep,
} from "~/features/nostr/relationship-evidence.server";

const giveaway = {
  id: "giveaway",
  userId: "owner",
  status: "DRAFT",
  updatedAt: new Date("2026-01-01T00:00:00Z"),
} as const;
const owner = "ff".repeat(32);
const key = (n: number) => n.toString(16).padStart(64, "0");
const event = "cc".repeat(32);
type Pair = Omit<FollowWitness, "status" | "source_event_id">;

describe("giveaway relationship checkpoint", () => {
  let persisted: StoredFixture | null;

  beforeEach(() => {
    vi.clearAllMocks();
    persisted = null;
    repo.findGiveawayForRelationshipWork.mockResolvedValue(giveaway);
    repo.readGiveawayRelationshipCheckpoint.mockImplementation(async () => ({
      checkpoint: persisted === null ? null : structuredClone(persisted),
    }));
    repo.saveGiveawayRelationshipCheckpoint.mockImplementation(
      async (_g, revision, checkpoint) => {
        if ((persisted?.revision ?? "") !== revision) return false;
        persisted = checkpoint === null ? null : structuredClone(checkpoint);
        return true;
      }
    );
    wire.readFollowWitnessStep.mockImplementation(async (pairs: Pair[]) => ({
      witnesses: pairs.map((pair) => ({
        ...pair,
        source_event_id: event,
        status: "present",
      })),
      issue: undefined,
    }));
    wire.revalidateFollowWitnesses.mockImplementation(async () => ({
      asOf: "2026-01-01T12:00:00.000Z",
      startedAt: performance.now(),
      invalidIndices: [],
    }));
  });

  it("freezes a large draft and lets bounded worker steps advance without a preview request", async () => {
    const keys = Array.from({ length: 2050 }, (_, i) => key(i + 1));
    const claim = { eventId: "work", lockId: "worker-lease" };

    await expect(
      verifyGiveawayParticipants(giveaway, owner, keys, { background: true })
    ).rejects.toMatchObject({
      unknownCount: 2050,
      issue: { reason: "checkpoint_background" },
    });
    expect(repo.saveGiveawayRelationshipCheckpoint).toHaveBeenLastCalledWith(
      giveaway,
      "",
      expect.objectContaining({
        background: {
          owner,
          candidates: keys,
          workflowRevision: giveaway.updatedAt.toISOString(),
          stepsRemaining: 28,
        },
      }),
      { schedule: true }
    );
    expect(wire.readFollowWitnessStep).not.toHaveBeenCalled();

    for (let step = 0; step < 10; step++) {
      expect(
        await advanceGiveawayRelationshipCheckpoint(giveaway.id, claim)
      ).toBeInstanceOf(Date);
    }
    await expect(
      advanceGiveawayRelationshipCheckpoint(giveaway.id, claim)
    ).resolves.toBeNull();
    expect(
      wire.readFollowWitnessStep.mock.calls.map(([pairs]) => pairs.length)
    ).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 50]);
    expect(
      repo.saveGiveawayRelationshipCheckpoint.mock.calls.at(-1)?.[2]
    ).toMatchObject({ next: 0, background: { stepsRemaining: 17 } });
    expect(wire.revalidateFollowWitnesses).not.toHaveBeenCalled();

    const reviewed = await verifyGiveawayParticipants(giveaway, owner, keys, {
      background: true,
    });
    expect(reviewed.followers.size).toBe(2050);
    expect(wire.revalidateFollowWitnesses).toHaveBeenCalledOnce();
  });

  it("skips a superseded workflow and terminates persistent missing evidence", async () => {
    const keys = Array.from({ length: 201 }, (_, i) => key(i + 1));
    const claim = { eventId: "work", lockId: "worker-lease" };
    await expect(
      verifyGiveawayParticipants(giveaway, owner, keys, { background: true })
    ).rejects.toMatchObject({ issue: { reason: "checkpoint_background" } });

    repo.findGiveawayForRelationshipWork.mockResolvedValueOnce({
      ...giveaway,
      updatedAt: new Date("2026-01-02T00:00:00Z"),
    });
    await expect(
      advanceGiveawayRelationshipCheckpoint(giveaway.id, claim)
    ).resolves.toBeNull();
    expect(wire.readFollowWitnessStep).not.toHaveBeenCalled();

    wire.readFollowWitnessStep.mockResolvedValue({
      witnesses: [],
      issue: undefined,
    });
    for (let step = 0; step < 27; step++) {
      expect(
        await advanceGiveawayRelationshipCheckpoint(giveaway.id, claim)
      ).toBeInstanceOf(Date);
    }
    await expect(
      advanceGiveawayRelationshipCheckpoint(giveaway.id, claim)
    ).resolves.toBeNull();
    await expect(
      verifyGiveawayParticipants(giveaway, owner, keys, { background: true })
    ).rejects.toMatchObject({ issue: { reason: "checkpoint_retry_limit" } });
    expect(wire.revalidateFollowWitnesses).not.toHaveBeenCalled();
  });

  it("requeues invalid witnesses against the current draft without running a winner action", async () => {
    const keys = Array.from({ length: 201 }, (_, i) => key(i + 1));
    const claim = { eventId: "work", lockId: "worker-lease" };
    await expect(
      verifyGiveawayParticipants(giveaway, owner, keys, { background: true })
    ).rejects.toMatchObject({ issue: { reason: "checkpoint_background" } });
    await advanceGiveawayRelationshipCheckpoint(giveaway.id, claim);
    await advanceGiveawayRelationshipCheckpoint(giveaway.id, claim);
    wire.revalidateFollowWitnesses.mockResolvedValueOnce({
      asOf: "2026-01-01T12:00:00.000Z",
      startedAt: performance.now(),
      invalidIndices: [199],
    });
    await expect(
      verifyGiveawayParticipants(giveaway, owner, keys, { background: true })
    ).rejects.toMatchObject({ unknownCount: 1 });
    expect(repo.saveGiveawayRelationshipCheckpoint).toHaveBeenLastCalledWith(
      giveaway,
      expect.any(String),
      expect.objectContaining({ next: 199 }),
      { schedule: true }
    );
    await advanceGiveawayRelationshipCheckpoint(giveaway.id, claim);
    expect(wire.readFollowWitnessStep).toHaveBeenLastCalledWith(
      [{ follower_pubkey: keys[199], followed_pubkey: owner }],
      expect.any(Number)
    );
  });

  it("resumes a large candidate set without rereading the prefix", async () => {
    const keys = Array.from({ length: 2050 }, (_, i) => key(i + 1));
    for (let step = 0; step < 10; step++) {
      await expect(
        verifyGiveawayParticipants(giveaway, owner, [...keys, keys[0]!, owner])
      ).rejects.toMatchObject({ unknownCount: 2050 - (step + 1) * 200 });
      expect(wire.revalidateFollowWitnesses).not.toHaveBeenCalled();
    }
    const result = await verifyGiveawayParticipants(
      giveaway,
      owner,
      keys.slice().reverse()
    );
    expect(result.followers.size).toBe(2050);
    expect(result.asOf).toBe("2026-01-01T12:00:00.000Z");
    expect(
      wire.readFollowWitnessStep.mock.calls.flatMap(([pairs]) =>
        pairs.map((pair) => pair.follower_pubkey)
      )
    ).toEqual(keys);
    expect(wire.revalidateFollowWitnesses).toHaveBeenCalledOnce();
  });

  it("rotates past timed-out candidates and later retries only unresolved pairs", async () => {
    const keys = Array.from({ length: 201 }, (_, i) => key(i + 1));
    wire.readFollowWitnessStep.mockResolvedValueOnce({
      witnesses: [],
      issue: { reason: "verification_incomplete" },
    });
    await expect(
      verifyGiveawayParticipants(giveaway, owner, keys)
    ).rejects.toMatchObject({
      unknownCount: 201,
    });
    await expect(
      verifyGiveawayParticipants(giveaway, owner, keys)
    ).rejects.toMatchObject({
      unknownCount: 1,
    });
    expect(
      wire.readFollowWitnessStep.mock.calls[1]?.[0]?.[0]?.follower_pubkey
    ).toBe(keys[200]);
    await expect(
      verifyGiveawayParticipants(giveaway, owner, keys)
    ).resolves.toMatchObject({ followers: new Set(keys) });
    expect(wire.readFollowWitnessStep.mock.calls[2]?.[0]).toHaveLength(1);
  });

  it("does not finalize changed winners and refreshes only the invalid witness", async () => {
    const keys = [key(1), key(2)];
    wire.revalidateFollowWitnesses.mockResolvedValueOnce({
      asOf: "2026-01-01T12:00:00.000Z",
      startedAt: performance.now(),
      invalidIndices: [1],
    });
    await expect(
      verifyGiveawayParticipants(giveaway, owner, keys)
    ).rejects.toMatchObject({
      unknownCount: 1,
    });
    wire.readFollowWitnessStep.mockResolvedValueOnce({
      witnesses: [
        {
          follower_pubkey: key(2),
          followed_pubkey: owner,
          source_event_id: key(89),
          status: "absent",
        },
      ],
      issue: undefined,
    });
    await expect(
      verifyGiveawayParticipants(giveaway, owner, keys)
    ).resolves.toMatchObject({ followers: new Set([keys[0]]) });
    expect(wire.readFollowWitnessStep.mock.calls[1]?.[0]).toEqual([
      { follower_pubkey: key(2), followed_pubkey: owner },
    ]);
  });

  it("rechecks a changed candidate set and expires old state", async () => {
    await verifyGiveawayParticipants(giveaway, owner, [key(1)]);
    await verifyGiveawayParticipants(giveaway, owner, [key(2)]);
    expect(wire.readFollowWitnessStep.mock.calls).toHaveLength(2);
    if (!persisted) throw new Error("Missing checkpoint");
    persisted.expiresAt = Date.now() - 1;
    await expect(
      verifyGiveawayParticipants(giveaway, owner, [key(2)])
    ).rejects.toMatchObject({ issue: { reason: "checkpoint_expired" } });
    expect(persisted).toBeNull();
  });

  it("never authorizes an invalid owner, malformed candidate or abandoned workflow", async () => {
    await expect(
      verifyGiveawayParticipants(giveaway, "invalid", [key(1)])
    ).rejects.toMatchObject({ issue: { reason: "invalid_owner" } });
    await expect(
      verifyGiveawayParticipants(giveaway, owner, ["invalid"])
    ).rejects.toMatchObject({ issue: { reason: "verification_incomplete" } });
    await expect(
      verifyGiveawayParticipants(giveaway, owner, [owner])
    ).resolves.toMatchObject({ asOf: null, followers: new Set() });
    repo.readGiveawayRelationshipCheckpoint.mockResolvedValueOnce(undefined);
    await expect(
      verifyGiveawayParticipants(giveaway, owner, [key(1)])
    ).rejects.toMatchObject({ issue: { reason: "checkpoint_conflict" } });
    expect(wire.readFollowWitnessStep).not.toHaveBeenCalled();
  });

  it("refuses ambiguous workflow or checkpoint revisions and oversized inputs", async () => {
    repo.saveGiveawayRelationshipCheckpoint.mockResolvedValueOnce(false);
    await expect(
      verifyGiveawayParticipants(giveaway, owner, [key(1)])
    ).rejects.toMatchObject({ issue: { reason: "checkpoint_conflict" } });
    const tooMany = Array.from({ length: 4001 }, (_, i) => key(i + 1));
    await expect(
      verifyGiveawayParticipants(giveaway, owner, tooMany)
    ).rejects.toMatchObject({
      issue: { reason: "candidate_limit", limit: 4000 },
    });
    expect(wire.revalidateFollowWitnesses).not.toHaveBeenCalled();
  });
});
