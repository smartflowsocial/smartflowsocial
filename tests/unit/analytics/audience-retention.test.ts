import { beforeEach, describe, expect, it, vi } from "vitest";

import { pruneVersionedAudienceHistory } from "~/features/analytics/audience-retention.server";
import { pruneAudienceObservations } from "~/features/analytics/data/follower-history.server";

const config = vi.hoisted(() => ({
  ANALYTICS_VERSIONED_AUDIENCE_RETENTION_DAYS: undefined as string | undefined,
}));
vi.mock("~/lib/env.server", () => ({ env: config }));
vi.mock("~/lib/error-logger.server", () => ({ logInfo: vi.fn() }));
vi.mock("~/features/analytics/data/follower-history.server", () => ({
  pruneAudienceObservations: vi.fn(),
}));

const now = new Date("2026-12-13T23:59:59Z");

describe("versioned audience retention", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    config.ANALYTICS_VERSIONED_AUDIENCE_RETENTION_DAYS = undefined;
    vi.mocked(pruneAudienceObservations).mockResolvedValue(0);
  });

  it.each([undefined, "0"])(
    "keeps expiry off with setting %s",
    async (setting) => {
      config.ANALYTICS_VERSIONED_AUDIENCE_RETENTION_DAYS = setting;
      await pruneVersionedAudienceHistory(now);
      expect(pruneAudienceObservations).not.toHaveBeenCalled();
    }
  );

  it.each(["365", "-366", "3e2", "366.2", "invalid"])(
    "rejects unsafe retention setting %s before touching storage",
    async (setting) => {
      config.ANALYTICS_VERSIONED_AUDIENCE_RETENTION_DAYS = setting;
      await expect(pruneVersionedAudienceHistory(now)).rejects.toThrow(
        "at least 366"
      );
      expect(pruneAudienceObservations).not.toHaveBeenCalled();
    }
  );

  it("expires only before the UTC boundary, with one bounded batch", async () => {
    config.ANALYTICS_VERSIONED_AUDIENCE_RETENTION_DAYS = "366";
    await pruneVersionedAudienceHistory(now);
    expect(pruneAudienceObservations).toHaveBeenCalledExactlyOnceWith(
      new Date("2025-12-13T00:00:00Z"),
      1_000
    );
  });
});
