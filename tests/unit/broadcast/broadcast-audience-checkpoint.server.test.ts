import { beforeEach, describe, expect, it, vi } from "vitest";

const services = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  witnesses: vi.fn(),
  revalidate: vi.fn(),
  checkpoint: null as object | null,
}));

vi.mock(
  "~/features/broadcast/broadcast-audience-checkpoint-data.server",
  () => ({
    readBroadcastAudienceCheckpoint: services.read,
    saveBroadcastAudienceCheckpoint: services.save,
  })
);

vi.mock(
  import("~/features/nostr/relationship-evidence.server"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    readFollowWitnessStep: services.witnesses,
    revalidateFollowWitnesses: services.revalidate,
  })
);

import { verifyCustomBroadcastAudience } from "~/features/broadcast/broadcast-audience-checkpoint.server";

const draft = {
  id: "draft",
  userId: "user",
  status: "DRAFT" as const,
  updatedAt: new Date(0),
};
const owner = "f".repeat(64);
const first = "a".repeat(64);
const second = "b".repeat(64);

describe("bounded custom broadcast checkpoints", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    services.checkpoint = null;
    services.read.mockImplementation(() => ({
      checkpoint: services.checkpoint,
    }));
    services.save.mockImplementation(
      (_draft, _expected, checkpoint: object | null) => {
        services.checkpoint = checkpoint;
        return true;
      }
    );
    services.witnesses.mockResolvedValue({ witnesses: [] });
    services.revalidate.mockResolvedValue({
      invalidIndices: [],
      asOf: new Date().toISOString(),
      startedAt: performance.now(),
    });
  });

  it("keeps the existing 2000-candidate cap and ignores repeated or self keys", async () => {
    const oversized = Array.from({ length: 2001 }, (_, index) =>
      index.toString(16).padStart(64, "0")
    );
    await expect(
      verifyCustomBroadcastAudience(draft, owner, oversized)
    ).rejects.toMatchObject({
      issue: { reason: "candidate_limit", limit: 2000 },
    });
    await expect(
      verifyCustomBroadcastAudience(draft, owner, [owner, owner])
    ).resolves.toEqual({
      present: [],
      absent: [],
      unknown: [],
    });
    expect(services.read).not.toHaveBeenCalled();
    expect(services.witnesses).not.toHaveBeenCalled();
  });

  it("ends a permanently unresolved attempt after three retries without progress", async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(
        verifyCustomBroadcastAudience(draft, owner, [first])
      ).rejects.toMatchObject({
        issue: { reason: "checkpoint_progress" },
        unknownCount: 1,
      });
    }
    await expect(
      verifyCustomBroadcastAudience(draft, owner, [first])
    ).rejects.toMatchObject({
      issue: { reason: "checkpoint_retry_limit" },
    });
    expect(services.witnesses).toHaveBeenCalledTimes(3);
    expect(services.revalidate).not.toHaveBeenCalled();
  });

  it("reports backend unavailability separately from an unsupported candidate count", async () => {
    services.witnesses.mockResolvedValueOnce({
      witnesses: [],
      issue: { reason: "backend_unavailable" },
    });
    await expect(
      verifyCustomBroadcastAudience(draft, owner, [first])
    ).rejects.toMatchObject({ issue: { reason: "backend_unavailable" } });
    expect(services.save).toHaveBeenCalledTimes(1);
    expect(services.revalidate).not.toHaveBeenCalled();
  });

  it("clears expired evidence without using it to authorize a later attempt", async () => {
    await expect(
      verifyCustomBroadcastAudience(draft, owner, [first])
    ).rejects.toMatchObject({ issue: { reason: "checkpoint_progress" } });
    const time = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.now() + 31 * 60_000);
    try {
      await expect(
        verifyCustomBroadcastAudience(draft, owner, [first])
      ).rejects.toMatchObject({ issue: { reason: "checkpoint_expired" } });
      expect(services.checkpoint).toBeNull();
      expect(services.witnesses).toHaveBeenCalledTimes(1);
      expect(services.revalidate).not.toHaveBeenCalled();
    } finally {
      time.mockRestore();
    }
  });

  it("uses the new draft's candidate identity and fences a competing checkpoint update", async () => {
    await expect(
      verifyCustomBroadcastAudience(draft, owner, [first])
    ).rejects.toMatchObject({
      issue: { reason: "checkpoint_progress" },
    });
    services.witnesses.mockResolvedValueOnce({
      witnesses: [
        {
          follower_pubkey: second,
          followed_pubkey: owner,
          source_event_id: second,
          status: "present",
        },
      ],
    });
    services.save.mockResolvedValueOnce(false);
    await expect(
      verifyCustomBroadcastAudience(
        { ...draft, updatedAt: new Date(1) },
        owner,
        [second]
      )
    ).rejects.toMatchObject({
      issue: { reason: "checkpoint_conflict" },
    });
    expect(services.witnesses.mock.calls[1]?.[0]).toEqual([
      { follower_pubkey: second, followed_pubkey: owner },
    ]);
    expect(services.revalidate).not.toHaveBeenCalled();
  });
});
