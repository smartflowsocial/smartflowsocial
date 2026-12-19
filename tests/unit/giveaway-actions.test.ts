/**
 * Unit tests for giveaway actions (create, preview, reroll, lock, cancel, markPaidOut, etc.).
 * Tests app/features/giveaway/giveaway-actions.server.ts
 */

import { createHash } from "node:crypto";

import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetUserById = vi.fn();
const mockGetUserSubscription = vi.fn();
const mockGetGiveawayPlanLimits = vi.fn();
const mockGetUserPlanType = vi.fn();
const mockGetPostsInScope = vi.fn();
const mockFetchGiveawayParticipants = vi.fn();
const mockProcessGiveawayParticipants = vi.fn();
const mockGetParticipantPubkeysForFollowScope = vi.fn();
const mockRunGiveawaySelection = vi.fn();
const mockRunGiveawaySelectionPerEngagement = vi.fn();
const mockCreateGiveawayRow = vi.fn();
const mockUpdateGiveawayRow = vi.fn();
const mockFindGiveawayByIdAndUser = vi.fn();
const mockDeleteGiveawayById = vi.fn();
const mockListGiveawaysByUserFromRepo = vi.fn();
const mockFindPaidFinalizationForLock = vi.fn();

vi.mock(
  "~/features/giveaway/repositories/giveaway-finalization-payment.server",
  () => ({
    findPaidFinalizationForLock: (...args: unknown[]) =>
      mockFindPaidFinalizationForLock(...args),
    listGiveawayFinalizationRecords: async () => [],
    expireGiveawayFinalizationByIds: async () => undefined,
  })
);

vi.mock("~/features/user", () => ({
  getUserById: (...args: unknown[]) => mockGetUserById(...args),
}));

vi.mock("~/features/payments/data", () => ({
  getUserSubscription: (...args: unknown[]) => mockGetUserSubscription(...args),
}));

vi.mock("~/features/payments/types", () => ({
  getUserPlanType: (...args: unknown[]) => mockGetUserPlanType(...args),
  getGiveawayPlanLimits: (...args: unknown[]) =>
    mockGetGiveawayPlanLimits(...args),
  getPlanDisplayName: () => "Test plan",
}));

vi.mock("~/features/payments/entitlements/deployment-mode.server", () => ({
  getEffectiveGiveawayPlanLimits: (...args: unknown[]) =>
    mockGetGiveawayPlanLimits(...args),
  currentDeployment: () => ({ mode: "hosted", operatorLimits: {} }),
}));

vi.mock("~/features/giveaway/giveaway-scope.server", () => ({
  getPostsInScope: (...args: unknown[]) => mockGetPostsInScope(...args),
}));

vi.mock("~/features/giveaway/giveaway.server", () => ({
  fetchGiveawayParticipants: (...args: unknown[]) =>
    mockFetchGiveawayParticipants(...args),
}));

vi.mock("~/features/giveaway/giveaway-loader.server", () => ({
  processGiveawayParticipants: (...args: unknown[]) =>
    mockProcessGiveawayParticipants(...args),
  getParticipantPubkeysForFollowScope: (...args: unknown[]) =>
    mockGetParticipantPubkeysForFollowScope(...args),
}));

vi.mock("~/features/giveaway/giveaway-selection.server", () => ({
  runGiveawaySelection: (...args: unknown[]) =>
    mockRunGiveawaySelection(...args),
  runGiveawaySelectionPerEngagement: (...args: unknown[]) =>
    mockRunGiveawaySelectionPerEngagement(...args),
  runGiveawayAccountPoolSelection: vi.fn(() => []),
  countEligibleAccountsForEngagementTypes: vi.fn(() => 2),
}));

vi.mock(
  "~/features/giveaway/repositories/giveaway-actions-data.server",
  () => ({
    createGiveaway: (...args: unknown[]) => mockCreateGiveawayRow(...args),
    updateGiveaway: (...args: unknown[]) => mockUpdateGiveawayRow(...args),
    updateGiveawayIfUnchanged: async (
      giveaway: { id: string },
      data: unknown
    ) => {
      await mockUpdateGiveawayRow(giveaway.id, data);
      return true;
    },
    findGiveawayByIdAndUser: (...args: unknown[]) =>
      mockFindGiveawayByIdAndUser(...args),
    deleteGiveawayById: (...args: unknown[]) => mockDeleteGiveawayById(...args),
    listGiveawaysByUser: (...args: unknown[]) =>
      mockListGiveawaysByUserFromRepo(...args),
  })
);

import type { Giveaway } from "~/features/giveaway/data/giveaway-prisma-types.server";
import {
  createGiveaway,
  getGiveawayById,
  previewGiveaway,
  rerollGiveaway,
  excludeWinnerAndRedraw,
  lockGiveaway,
  cancelGiveaway,
  deleteGiveaway,
  markGiveawayPaidOut,
  listGiveawaysByUser,
} from "~/features/giveaway/giveaway-actions.server";
import { RelationshipEvidencePending } from "~/features/nostr/relationship-evidence.server";

describe("giveaway-actions", () => {
  const userId = "user-1";
  const giveawayId = "gw-1";

  beforeEach(() => {
    vi.clearAllMocks();
    mockFindPaidFinalizationForLock.mockReset();
    mockGetUserPlanType.mockReturnValue("pro");
    mockGetGiveawayPlanLimits.mockReturnValue({
      canUseQueueScope: true,
      maxWinnerCount: 10,
    });
    mockGetUserSubscription.mockResolvedValue({});
    mockGetUserById.mockResolvedValue({
      id: userId,
      npub: "npub_user",
      filterMuted: false,
      mutedList: null,
    });
    mockProcessGiveawayParticipants.mockImplementation((events: unknown[]) =>
      Promise.resolve(events)
    );
    mockFetchGiveawayParticipants.mockResolvedValue({
      relatedEvents: [
        { id: "ev1", pubkey: "pk1", created_at: 1, kind: 7 },
        { id: "ev2", pubkey: "pk2", created_at: 2, kind: 7 },
      ],
    });
    mockRunGiveawaySelection.mockReturnValue([
      {
        pubkey: "pk1",
        npub: "npub1",
        qualifyingActions: [{ kind: 7, eventId: "ev1" }],
      },
    ]);
  });

  describe("getGiveawayById", () => {
    it("returns giveaway from repo", async () => {
      const g = {
        id: giveawayId,
        userId,
        status: "DRAFT",
      } as unknown as Giveaway;
      mockFindGiveawayByIdAndUser.mockResolvedValue(g);
      const result = await getGiveawayById(giveawayId, userId);
      expect(result).toEqual(g);
      expect(mockFindGiveawayByIdAndUser).toHaveBeenCalledWith(
        giveawayId,
        userId
      );
    });

    it("returns null when not found", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue(null);
      const result = await getGiveawayById(giveawayId, userId);
      expect(result).toBeNull();
    });
  });

  describe("createGiveaway", () => {
    it("calls repo create with expected shape", async () => {
      const created = {
        id: giveawayId,
        userId,
        status: "DRAFT",
        scopeType: "PERIOD",
        scopeReference: { days: 7 },
        winnerCount: 2,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
      } as unknown as Giveaway;
      mockCreateGiveawayRow.mockResolvedValue(created);

      await createGiveaway(userId, {
        scopeType: "PERIOD",
        scopeReference: { days: 7 },
        engagementTypes: ["REACTION", "ZAP"],
        winnerCount: 2,
      });

      expect(mockCreateGiveawayRow).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          scopeType: "PERIOD",
          scopeReference: { days: 7 },
          winnerCount: 2,
          status: "DRAFT",
          selectionMode: "UNIQUE_USER",
        })
      );
    });

    it("throws when queue scope used and plan cannot use queue", async () => {
      mockGetGiveawayPlanLimits.mockReturnValue({
        canUseQueueScope: false,
        maxWinnerCount: 10,
      });

      await expect(
        createGiveaway(userId, {
          scopeType: "QUEUE",
          scopeReference: { queueId: "q1" },
          engagementTypes: ["REACTION"],
          winnerCount: 1,
        })
      ).rejects.toThrow("Queue filter is available on paid plans");
    });

    it("persists simple payout intent for FOLLOWERS scope", async () => {
      const created = {
        id: giveawayId,
        userId,
        status: "DRAFT",
        scopeType: "FOLLOWERS",
      } as unknown as Giveaway;
      mockCreateGiveawayRow.mockResolvedValue(created);

      await createGiveaway(userId, {
        scopeType: "FOLLOWERS",
        scopeReference: {},
        engagementTypes: ["REACTION"],
        winnerCount: 5,
        engagementConfig: { _simpleUnified: { satsPerWinner: 100 } },
      });

      expect(mockCreateGiveawayRow).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          scopeType: "FOLLOWERS",
          winnerCount: 5,
          plannedPayoutSats: 500,
          engagementConfig: { _simpleUnified: { satsPerWinner: 100 } },
        })
      );
    });

    it("persists simple payout intent for FOLLOWING scope", async () => {
      const created = {
        id: giveawayId,
        userId,
        status: "DRAFT",
        scopeType: "FOLLOWING",
      } as unknown as Giveaway;
      mockCreateGiveawayRow.mockResolvedValue(created);

      await createGiveaway(userId, {
        scopeType: "FOLLOWING",
        scopeReference: {},
        engagementTypes: ["REACTION"],
        winnerCount: 5,
        engagementConfig: { _simpleUnified: { satsPerWinner: 100 } },
      });

      expect(mockCreateGiveawayRow).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          scopeType: "FOLLOWING",
          winnerCount: 5,
          plannedPayoutSats: 500,
          engagementConfig: { _simpleUnified: { satsPerWinner: 100 } },
        })
      );
    });
  });

  function relationshipBasedGiveaway() {
    return {
      id: giveawayId,
      userId,
      status: "PREVIEWED",
      scopeType: "PERIOD",
      scopeReference: { days: 7 },
      winnerCount: 1,
      engagementTypes: ["REACTION"],
      selectionMode: "UNIQUE_USER",
      engagementConfig: null,
      engagementWeights: null,
      filters: { excludeNonFollowers: true },
      winnerSnapshot: [
        {
          pubkey: "pk1",
          npub: "npub1",
          qualifyingActions: [],
          satsPerWinner: 0,
        },
      ],
    };
  }

  describe("relationship-based giveaway decisions", () => {
    beforeEach(() => {
      mockGetPostsInScope.mockResolvedValue([{ signedEvent: { id: "ev1" } }]);
    });

    it.each([
      ["preview", () => previewGiveaway(userId, giveawayId)],
      ["reroll", () => rerollGiveaway(userId, giveawayId)],
      ["redraw", () => excludeWinnerAndRedraw(userId, giveawayId, "pk1")],
    ] as const)(
      "preserves the prior draw when %s is pending",
      async (_name, run) => {
        mockFindGiveawayByIdAndUser.mockResolvedValue(
          relationshipBasedGiveaway()
        );
        mockProcessGiveawayParticipants.mockRejectedValueOnce(
          new RelationshipEvidencePending(1, 2)
        );
        await expect(run()).resolves.toEqual({
          winners: [],
          error:
            "Relationship evidence is pending for 1 of 2 accounts. Retry before finalizing.",
        });
        expect(mockUpdateGiveawayRow).not.toHaveBeenCalled();
        expect(mockRunGiveawaySelection).not.toHaveBeenCalled();
      }
    );

    it("propagates unexpected preview failures without recording a draw", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue(
        relationshipBasedGiveaway()
      );
      mockProcessGiveawayParticipants.mockRejectedValueOnce(
        new Error("other workflow failure")
      );
      await expect(previewGiveaway(userId, giveawayId)).rejects.toThrow(
        "other workflow failure"
      );
      expect(mockUpdateGiveawayRow).not.toHaveBeenCalled();
    });

    it("records the eligible account set on preview and checks it before locking", async () => {
      const row = relationshipBasedGiveaway();
      mockFindGiveawayByIdAndUser.mockResolvedValue(row);
      const relationshipPolicy = "local-current-contact-list-v1";
      const relationshipPoolHash = createHash("sha256")
        .update(JSON.stringify(["pk1", "pk2"]))
        .digest("hex");
      await previewGiveaway(userId, giveawayId);
      const previewCall: unknown[] = mockUpdateGiveawayRow.mock.lastCall ?? [];
      const [previewedId, previewUpdate] = previewCall;
      expect(previewedId).toBe(giveawayId);
      expect(previewUpdate).toMatchObject({
        lastPreviewMeta: { relationshipPolicy, relationshipPoolHash },
      });
      mockUpdateGiveawayRow.mockClear();
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        ...row,
        lastPreviewMeta: { relationshipPolicy, relationshipPoolHash },
      });

      mockProcessGiveawayParticipants.mockRejectedValueOnce(
        new RelationshipEvidencePending(1, 2)
      );
      await expect(lockGiveaway(userId, giveawayId)).resolves.toEqual({
        success: false,
        error:
          "Relationship evidence is pending for 1 of 2 accounts. Retry before finalizing.",
      });
      mockProcessGiveawayParticipants.mockResolvedValueOnce([
        { id: "ev1", pubkey: "pk1", created_at: 1, kind: 7 },
      ]);
      await expect(lockGiveaway(userId, giveawayId)).resolves.toEqual({
        success: false,
        error:
          "The locally indexed eligible audience changed. Preview the giveaway again before locking winners.",
      });
      expect(mockUpdateGiveawayRow).not.toHaveBeenCalled();

      mockProcessGiveawayParticipants.mockResolvedValueOnce([
        { id: "ev2", pubkey: "pk2", created_at: 2, kind: 7 },
        { id: "ev1", pubkey: "pk1", created_at: 1, kind: 7 },
      ]);
      await expect(lockGiveaway(userId, giveawayId)).resolves.toEqual({
        success: true,
      });
      expect(mockUpdateGiveawayRow).toHaveBeenLastCalledWith(
        giveawayId,
        expect.objectContaining({ status: "LOCKED" })
      );
    });
  });

  describe("previewGiveaway", () => {
    it("returns error when giveaway not found", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue(null);
      const result = await previewGiveaway(userId, giveawayId);
      expect(result.winners).toEqual([]);
      expect(result.error).toBe("Giveaway not found");
    });

    it("returns error when status is not DRAFT or PREVIEWED", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "LOCKED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: null,
      });
      const result = await previewGiveaway(userId, giveawayId);
      expect(result.error).toBe("Giveaway cannot be previewed");
    });

    it("fetches participants, runs selection, updates status and snapshot", async () => {
      mockGetPostsInScope.mockResolvedValue([
        {
          id: "post-1",
          signedEvent: { id: "ev1" },
          currentState: "PUBLISHED",
          queueType: {},
        },
      ]);
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "DRAFT",
        scopeType: "PERIOD",
        scopeReference: { days: 7 },
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: null,
      });
      mockUpdateGiveawayRow.mockResolvedValue({});

      const result = await previewGiveaway(userId, giveawayId);

      expect(result.error).toBeUndefined();
      expect(result.winners).toHaveLength(1);
      expect(mockUpdateGiveawayRow).toHaveBeenCalledWith(
        giveawayId,
        expect.objectContaining({ status: "PREVIEWED" })
      );
    });

    it("uses runGiveawaySelectionPerEngagement when engagementConfig present", async () => {
      mockGetPostsInScope.mockResolvedValue([
        {
          id: "post-1",
          signedEvent: { id: "ev1" },
          currentState: "PUBLISHED",
          queueType: {},
        },
      ]);
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "DRAFT",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 2,
        engagementTypes: ["REACTION", "ZAP"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: { REACTION: { winnerCount: 1, satsPerWinner: 100 } },
        engagementWeights: null,
        filters: null,
        winnerSnapshot: null,
      });
      mockRunGiveawaySelectionPerEngagement.mockReturnValue([
        {
          pubkey: "pk1",
          npub: "npub1",
          qualifyingActions: [],
          engagementType: "REACTION",
          satsPerWinner: 100,
        },
      ]);
      mockUpdateGiveawayRow.mockResolvedValue({});

      await previewGiveaway(userId, giveawayId);

      expect(mockRunGiveawaySelectionPerEngagement).toHaveBeenCalled();
      expect(mockRunGiveawaySelection).not.toHaveBeenCalled();
    });
  });

  describe("rerollGiveaway", () => {
    it("returns error when not found", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue(null);
      const result = await rerollGiveaway(userId, giveawayId);
      expect(result.error).toBe("Giveaway not found");
    });

    it("returns error when status is not PREVIEWED", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "DRAFT",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: null,
      });
      const result = await rerollGiveaway(userId, giveawayId);
      expect(result.error).toBe("Only previewed giveaways can be rerolled");
    });
  });

  describe("lockGiveaway", () => {
    it("returns error when not found", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue(null);
      const result = await lockGiveaway(userId, giveawayId);
      expect(result.success).toBe(false);
      expect(result.error).toBe("Giveaway not found");
    });

    it("requires a legacy relationship-based preview to be drawn under the corrected policy before locking", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "PREVIEWED",
        scopeType: "PERIOD",
        filters: { excludeNonFollowers: true },
        winnerSnapshot: [{ pubkey: "pk1" }],
        lastPreviewMeta: null,
      });
      const result = await lockGiveaway(userId, giveawayId);
      expect(result.success).toBe(false);
      expect(result.error).toContain("Preview the giveaway again");
      expect(mockUpdateGiveawayRow).not.toHaveBeenCalled();
    });

    it("updates status to LOCKED when PREVIEWED and has winners (no fee)", async () => {
      mockGetUserPlanType.mockReturnValue("pro");
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "PREVIEWED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: [
          {
            pubkey: "pk1",
            npub: "npub1",
            qualifyingActions: [],
            satsPerWinner: 0,
          },
        ],
      });
      mockUpdateGiveawayRow.mockResolvedValue({});

      const result = await lockGiveaway(userId, giveawayId);

      expect(result.success).toBe(true);
      expect(mockFindPaidFinalizationForLock).not.toHaveBeenCalled();
      expect(mockUpdateGiveawayRow).toHaveBeenCalled();
      const updatePayload = mockUpdateGiveawayRow.mock.calls[0]?.[1] as {
        status?: string;
        payoutState?: Record<string, { status?: string }>;
        finalizationFeeStatus?: string;
      };
      expect(updatePayload).toMatchObject({
        status: "LOCKED",
        payoutState: { pk1: { status: "pending" } },
        finalizationFeeStatus: "NONE",
      });
    });

    it("rejects lock on free plan when fee due and not paid", async () => {
      mockGetUserPlanType.mockReturnValue("free");
      mockFindPaidFinalizationForLock.mockResolvedValue(null);
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "PREVIEWED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: [
          {
            pubkey: "pk1",
            npub: "npub1",
            qualifyingActions: [],
            satsPerWinner: 1000,
          },
        ],
      });

      const result = await lockGiveaway(userId, giveawayId);
      expect(result.success).toBe(false);
      expect(result.error).toContain("finalization fee");
      expect(mockUpdateGiveawayRow).not.toHaveBeenCalled();
    });

    it("locks when free plan fee is paid for current preview hash", async () => {
      mockGetUserPlanType.mockReturnValue("free");
      mockFindPaidFinalizationForLock.mockResolvedValue({ id: "pay1" });
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "PREVIEWED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: [
          {
            pubkey: "pk1",
            npub: "npub1",
            qualifyingActions: [],
            satsPerWinner: 1000,
          },
        ],
      });
      mockUpdateGiveawayRow.mockResolvedValue({});

      const result = await lockGiveaway(userId, giveawayId);
      expect(result.success).toBe(true);
      expect(mockUpdateGiveawayRow).toHaveBeenCalled();
    });

    it("returns success when already LOCKED (idempotent)", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "LOCKED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: [
          { pubkey: "pk1", npub: "npub1", qualifyingActions: [] },
        ],
      });

      const result = await lockGiveaway(userId, giveawayId);
      expect(result.success).toBe(true);
      expect(mockUpdateGiveawayRow).not.toHaveBeenCalled();
    });
  });

  describe("cancelGiveaway", () => {
    it("returns error when LOCKED or PAID_OUT", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "LOCKED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: [],
      });
      const result = await cancelGiveaway(userId, giveawayId);
      expect(result.success).toBe(false);
      expect(result.error).toContain("Cannot cancel");
    });

    it("updates status to CANCELLED", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "DRAFT",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: null,
      });
      mockUpdateGiveawayRow.mockResolvedValue({});

      const result = await cancelGiveaway(userId, giveawayId);
      expect(result.success).toBe(true);
      expect(mockUpdateGiveawayRow).toHaveBeenCalledWith(
        giveawayId,
        expect.objectContaining({ status: "CANCELLED" })
      );
    });
  });

  describe("markGiveawayPaidOut", () => {
    it("returns error when status is not LOCKED", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "PREVIEWED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: [],
      });
      const result = await markGiveawayPaidOut(userId, giveawayId);
      expect(result.success).toBe(false);
      expect(result.error).toContain("Only locked");
    });

    it("returns error when winners pending and no override", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "LOCKED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: [
          { pubkey: "pk1", npub: "npub1", qualifyingActions: [] },
        ],
        payoutState: {
          pk1: { status: "pending", updatedAt: new Date().toISOString() },
        },
      });

      const result = await markGiveawayPaidOut(userId, giveawayId);
      expect(result.success).toBe(false);
      expect(result.error).toContain("Mark each winner");
      expect(mockUpdateGiveawayRow).not.toHaveBeenCalled();
    });

    it("updates status to PAID_OUT when all winners settled", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "LOCKED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: [
          { pubkey: "pk1", npub: "npub1", qualifyingActions: [] },
        ],
        payoutState: {
          pk1: { status: "sent", updatedAt: new Date().toISOString() },
        },
      });
      mockUpdateGiveawayRow.mockResolvedValue({});

      const result = await markGiveawayPaidOut(userId, giveawayId);
      expect(result.success).toBe(true);
      expect(mockUpdateGiveawayRow).toHaveBeenCalledWith(
        giveawayId,
        expect.objectContaining({ status: "PAID_OUT" })
      );
    });

    it("updates status to PAID_OUT with override when pending", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "LOCKED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: [
          { pubkey: "pk1", npub: "npub1", qualifyingActions: [] },
        ],
        payoutState: {
          pk1: { status: "pending", updatedAt: new Date().toISOString() },
        },
      });
      mockUpdateGiveawayRow.mockResolvedValue({});

      const result = await markGiveawayPaidOut(userId, giveawayId, {
        completeOverrideReason: "Paid offline manually today",
      });
      expect(result.success).toBe(true);
      expect(mockUpdateGiveawayRow).toHaveBeenCalledWith(
        giveawayId,
        expect.objectContaining({ status: "PAID_OUT" })
      );
    });
  });

  describe("deleteGiveaway", () => {
    it("returns error when LOCKED or PAID_OUT", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "LOCKED",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: [],
      });
      const result = await deleteGiveaway(userId, giveawayId);
      expect(result.success).toBe(false);
      expect(mockDeleteGiveawayById).not.toHaveBeenCalled();
    });

    it("calls deleteGiveawayById when DRAFT", async () => {
      mockFindGiveawayByIdAndUser.mockResolvedValue({
        id: giveawayId,
        userId,
        status: "DRAFT",
        scopeType: "PERIOD",
        scopeReference: {},
        winnerCount: 1,
        engagementTypes: ["REACTION"],
        selectionMode: "UNIQUE_USER",
        engagementConfig: null,
        engagementWeights: null,
        filters: null,
        winnerSnapshot: null,
      });
      mockDeleteGiveawayById.mockResolvedValue({});

      const result = await deleteGiveaway(userId, giveawayId);
      expect(result.success).toBe(true);
      expect(mockDeleteGiveawayById).toHaveBeenCalledWith(giveawayId);
    });
  });

  describe("listGiveawaysByUser", () => {
    it("returns list from repo", async () => {
      const list = [{ id: "gw1", userId, status: "DRAFT" }] as Giveaway[];
      mockListGiveawaysByUserFromRepo.mockResolvedValue(list);
      const result = await listGiveawaysByUser(userId);
      expect(result).toEqual(list);
      expect(mockListGiveawaysByUserFromRepo).toHaveBeenCalledWith(
        userId,
        undefined
      );
    });
  });
});
