import { beforeEach, describe, expect, it, vi } from "vitest";

const jobs = vi.hoisted(() => ({
  claimOutboxEvent: vi.fn(),
  deadLetterOutboxEvent: vi.fn(),
  deferOutboxEvent: vi.fn(),
  getUnprocessedOutboxEvents: vi.fn(),
  markOutboxEventFailed: vi.fn(),
  removeFinishedGiveawayRelationshipJob: vi.fn(),
}));
const advance = vi.hoisted(() => vi.fn());
vi.mock("~/infra/outbox/outbox.server", () => jobs);
vi.mock("~/lib/error-logger.server", () => ({ logError: vi.fn() }));
vi.mock("~/features/giveaway/giveaway-relationship-checkpoint.server", () => ({
  advanceGiveawayRelationshipCheckpoint: advance,
}));

import { processOneGiveawayRelationshipJob } from "~/features/giveaway/giveaway-relationship-work.server";

const event = {
  id: "job",
  aggregateId: "giveaway",
  aggregateType: "Giveaway",
  attempts: 0,
};
const claim = { eventId: "job", lockId: "active-lease" };

describe("background giveaway eligibility work", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    jobs.getUnprocessedOutboxEvents.mockResolvedValue([event]);
    jobs.claimOutboxEvent.mockResolvedValue({ lockId: claim.lockId });
  });

  it("uses only one job from the eligibility lane and defers useful progress under its claim", async () => {
    const nextAttemptAt = new Date();
    advance.mockResolvedValue(nextAttemptAt);
    await processOneGiveawayRelationshipJob();
    expect(jobs.getUnprocessedOutboxEvents).toHaveBeenCalledWith(
      1,
      expect.any(Date),
      { giveawayRelationships: true }
    );
    expect(advance).toHaveBeenCalledWith("giveaway", claim);
    expect(jobs.deferOutboxEvent).toHaveBeenCalledWith({
      ...claim,
      nextAttemptAt,
    });
    expect(jobs.removeFinishedGiveawayRelationshipJob).not.toHaveBeenCalled();
  });

  it("removes only its own finished job without invoking any winner operation", async () => {
    advance.mockResolvedValue(null);
    await processOneGiveawayRelationshipJob();
    expect(jobs.removeFinishedGiveawayRelationshipJob).toHaveBeenCalledWith(
      claim
    );
    expect(jobs.deferOutboxEvent).not.toHaveBeenCalled();
  });

  it("does no work for empty, lost, or malformed claims", async () => {
    jobs.getUnprocessedOutboxEvents.mockResolvedValueOnce([]);
    await processOneGiveawayRelationshipJob();
    jobs.claimOutboxEvent.mockResolvedValueOnce(null);
    await processOneGiveawayRelationshipJob();
    jobs.getUnprocessedOutboxEvents.mockResolvedValueOnce([
      { ...event, aggregateType: "Post" },
    ]);
    await processOneGiveawayRelationshipJob();
    expect(advance).not.toHaveBeenCalled();
    expect(jobs.deadLetterOutboxEvent).toHaveBeenCalledWith({
      ...claim,
      errorMessage: "Invalid giveaway relationship checkpoint job payload",
    });
  });

  it("backs off transient infrastructure errors and records finite exhaustion", async () => {
    advance.mockRejectedValue(new Error("storage unavailable"));
    await processOneGiveawayRelationshipJob();
    expect(jobs.markOutboxEventFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        ...claim,
        errorMessage: "Giveaway relationship checkpoint worker failed",
      })
    );
    expect(jobs.markOutboxEventFailed.mock.calls[0]?.[0]).toHaveProperty(
      "nextAttemptAt"
    );
    jobs.getUnprocessedOutboxEvents.mockResolvedValueOnce([
      { ...event, attempts: 3 },
    ]);
    await processOneGiveawayRelationshipJob();
    expect(jobs.deadLetterOutboxEvent).toHaveBeenCalledWith({
      ...claim,
      errorMessage: "Giveaway relationship checkpoint worker failed",
    });
  });
});
