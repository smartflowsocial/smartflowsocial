import { describe, expect, it, vi } from "vitest";

import { linkAnalyticsDraft } from "~/features/analytics/data/content-catalog.server";
import {
  opportunityWindows,
  recordOpportunityInteraction,
  registerOpportunities,
} from "~/features/analytics/data/opportunity-observation.server";

const { tx, canSaveAnalyticsHistory, protectCreatorHistorySources } =
  vi.hoisted(() => ({
    tx: {
      analyticsFollowUp: { upsert: vi.fn() },
      analyticsOpportunityObservation: {
        createMany: vi.fn(),
        findMany: vi.fn(),
        updateMany: vi.fn(),
      },
    },
    canSaveAnalyticsHistory: vi.fn(),
    protectCreatorHistorySources: vi.fn(),
  }));

vi.mock("~/lib/prisma.server", () => ({
  prisma: {
    $transaction: (work: (client: typeof tx) => unknown) => work(tx),
  },
}));

vi.mock("~/features/analytics/data/history-lock.server", () => ({
  canSaveAnalyticsHistory,
}));

vi.mock("~/features/analytics/data/checkpoint-custody.server", () => ({
  protectCreatorHistorySources,
}));

const now = new Date("2026-03-30T00:01:00Z");
const id = "4fe8df2d-2f07-42e5-b45d-beab82f47d8b";
const suggestion = {
  sourcePostId: "lineage",
  sourceEventId: "source",
  rule: "seasonal-reposts-v1",
  evidence: {
    reposts: 9,
    median: 3,
    peers: 12,
    seasonStart: null,
    seasonEnd: null,
  },
};

describe("saved recommendations", () => {
  it("uses the current local Monday and local bounds across the prior-year clock change", () => {
    const range = opportunityWindows("Europe/Riga", now);
    expect(range.localWeek).toBe("2026-03-30");
    expect(range.seasonStart.toISOString()).toBe("2025-03-22T22:00:00.000Z");
    expect(range.seasonEnd.toISOString()).toBe("2025-04-19T21:00:00.000Z");
    expect(opportunityWindows("America/New_York", now).localWeek).toBe(
      "2026-03-23"
    );
  });

  it("matches the recorded source and rule on retry and keeps eligibility metadata", async () => {
    canSaveAnalyticsHistory.mockResolvedValue(true);
    tx.analyticsOpportunityObservation.findMany.mockResolvedValue([
      { id, ...suggestion },
    ]);
    const result = await registerOpportunities(
      "owner",
      "profile",
      "2026-03-30",
      now,
      [suggestion]
    );
    expect(result.get("source")).toBe(id);
    expect(
      tx.analyticsOpportunityObservation.createMany
    ).toHaveBeenLastCalledWith({
      skipDuplicates: true,
      data: [
        {
          ...suggestion,
          userId: "owner",
          pubkey: "profile",
          localWeek: "2026-03-30",
          eligibleAt: now,
        },
      ],
    });
    const replaced = await registerOpportunities(
      "owner",
      "profile",
      "2026-03-30",
      now,
      [{ ...suggestion, sourceEventId: "different-edition" }]
    );
    expect(replaced.size).toBe(0);
  });

  it("does not restore eligibility captured before a history reset", async () => {
    canSaveAnalyticsHistory.mockResolvedValue(false);
    tx.analyticsOpportunityObservation.createMany.mockClear();
    expect(
      (
        await registerOpportunities("owner", "profile", "2026-03-30", now, [
          suggestion,
        ])
      ).size
    ).toBe(0);
    expect(
      tx.analyticsOpportunityObservation.createMany
    ).not.toHaveBeenCalled();
  });

  it("protects only the stored edition and refuses to report an unprotected save", async () => {
    canSaveAnalyticsHistory.mockResolvedValue(true);
    tx.analyticsOpportunityObservation.findMany.mockResolvedValue([
      { id, ...suggestion },
    ]);
    protectCreatorHistorySources.mockRejectedValueOnce(
      new Error("custody refused")
    );

    const result = await registerOpportunities(
      "owner",
      "profile",
      "2026-03-30",
      now,
      [suggestion, { ...suggestion, sourceEventId: "different-edition" }]
    );

    expect(protectCreatorHistorySources).toHaveBeenLastCalledWith(tx, [
      suggestion.sourceEventId,
    ]);
    expect(result.size).toBe(0);
  });

  it("protects a follow-up source only for an actual saved kind-1 reference", async () => {
    const stored = { sourceEventId: suggestion.sourceEventId };
    tx.analyticsFollowUp.upsert.mockResolvedValue(stored);
    protectCreatorHistorySources.mockClear();

    await expect(
      linkAnalyticsDraft(
        "owner",
        "profile",
        "draft",
        stored.sourceEventId,
        1,
        24,
        "replies"
      )
    ).resolves.toBe(stored);
    expect(protectCreatorHistorySources).toHaveBeenLastCalledWith(tx, [
      stored.sourceEventId,
    ]);

    protectCreatorHistorySources.mockClear();
    await linkAnalyticsDraft(
      "owner",
      "profile",
      "draft",
      stored.sourceEventId,
      30023,
      24,
      "replies"
    );
    expect(protectCreatorHistorySources).not.toHaveBeenCalled();
  });

  it("records the first view and first open only for the authenticated profile", async () => {
    tx.analyticsOpportunityObservation.updateMany.mockClear();
    const form = new FormData();
    form.set("intent", "opportunity-opened");
    form.set("opportunity", "not-a-uuid");
    expect(
      await recordOpportunityInteraction("owner", "profile", form, now)
    ).toBe(false);
    expect(
      tx.analyticsOpportunityObservation.updateMany
    ).not.toHaveBeenCalled();
    form.set("opportunity", id);
    expect(
      await recordOpportunityInteraction("owner", "profile", form, now)
    ).toBe(true);
    const scope = {
      id,
      userId: "owner",
      pubkey: "profile",
      eligibleAt: { lte: now },
    };
    expect(tx.analyticsOpportunityObservation.updateMany.mock.calls).toEqual([
      [{ where: { ...scope, openedAt: null }, data: { openedAt: now } }],
      [{ where: { ...scope, viewedAt: null }, data: { viewedAt: now } }],
    ]);
  });
});
