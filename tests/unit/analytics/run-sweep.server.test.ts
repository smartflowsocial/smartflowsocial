import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  collectRecentPublicationInventory,
  createAnalyticsDirectory,
  indexRecentPublications,
  listRecentUncollectedPublications,
} from "~/features/analytics/data/post-analytics-store.server";
import { createPostAnalyticsSource } from "~/features/analytics/post-analytics-source.server";
import { probePostParity } from "~/features/analytics/post-parity.server";
import {
  collectViewerPostAnalytics,
  runPaidPostAnalyticsSweep,
  runRecentPostAnalyticsSweep,
} from "~/features/analytics/run-sweep.server";
import {
  collectTrackedSnapshot,
  collectUserPostAnalytics,
  prefetchCanonicalSnapshots,
  runPostAnalyticsSweep,
  type AnalyticsDirectory,
} from "~/features/analytics/sweep";
import { isSubscriptionActiveForGating } from "~/features/payments/subscriptions.server";

const fixtures = vi.hoisted(() => ({
  directory: { getSync: vi.fn<AnalyticsDirectory["getSync"]>() },
  getTrackedContent: vi.fn(),
  source: {},
  env: {
    POST_ANALYTICS_BATCH_SIZE: undefined as string | undefined,
    POST_ANALYTICS_CONCURRENCY: undefined as string | undefined,
  },
}));

vi.mock("~/features/analytics/data/content-catalog.server", () => ({
  getTrackedContent: fixtures.getTrackedContent,
}));
vi.mock("~/features/analytics/data/post-analytics-store.server", () => ({
  collectRecentPublicationInventory: vi.fn(),
  createAnalyticsDirectory: vi.fn(() => fixtures.directory),
  indexRecentPublications: vi.fn(),
  listRecentUncollectedPublications: vi.fn(),
}));
vi.mock("~/features/analytics/post-analytics-source.server", () => ({
  createPostAnalyticsSource: vi.fn(() => fixtures.source),
}));
vi.mock("~/features/analytics/post-parity.server", () => ({
  probePostParity: vi.fn(),
}));
vi.mock("~/features/analytics/sweep", () => ({
  collectTrackedSnapshot: vi.fn(),
  collectUserPostAnalytics: vi.fn(),
  prefetchCanonicalSnapshots: vi.fn(),
  runPostAnalyticsSweep: vi.fn(),
}));
vi.mock("~/features/payments/subscriptions.server", () => ({
  isSubscriptionActiveForGating: vi.fn(),
}));
vi.mock("~/lib/env.server", () => ({ env: fixtures.env }));
vi.mock("~/lib/error-logger.server", () => ({ logWarning: vi.fn() }));

const paid = vi.mocked(isSubscriptionActiveForGating);
const collect = vi.mocked(collectUserPostAnalytics);
const now = new Date("2026-12-11T12:00:00Z");
const cutoff = new Date("2026-12-11T11:45:00Z");
const incomplete = { backfillComplete: false, nextCursor: null, updatedAt: 0 };

describe("post analytics entry points", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Date, "now").mockReturnValue(now.getTime());
    fixtures.env.POST_ANALYTICS_BATCH_SIZE = undefined;
    fixtures.env.POST_ANALYTICS_CONCURRENCY = "8";
    paid.mockResolvedValue(true);
    collect.mockResolvedValue({
      discovered: 0,
      snapshotted: 0,
      unavailable: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    { title: "a new catalog", sync: null, discover: true },
    { title: "an older failed check", sync: incomplete, discover: true },
    {
      title: "a recent failed check",
      sync: { ...incomplete, updatedAt: now.getTime() },
      discover: false,
    },
    {
      title: "an unfinished backfill with a saved cursor",
      sync: { ...incomplete, nextCursor: "saved-cursor" },
      discover: false,
    },
    {
      title: "a completed backfill",
      sync: { ...incomplete, backfillComplete: true },
      discover: false,
    },
  ])("checks tracked posts for $title", async ({ sync, discover }) => {
    fixtures.directory.getSync.mockResolvedValue(sync);

    await expect(collectViewerPostAnalytics("viewer")).resolves.toBe(false);

    expect(fixtures.directory.getSync).toHaveBeenCalledWith("viewer", "notes");
    expect(createPostAnalyticsSource).toHaveBeenCalledWith({
      pageLimit: 30,
      timeoutMs: 2_000,
    });
    expect(collect).toHaveBeenCalledWith(
      fixtures.source,
      fixtures.directory,
      "viewer",
      {
        snapshotLimit: 4,
        concurrency: 8,
        checkedBefore: cutoff,
        discover,
        stream: "notes",
      }
    );
  });

  it("leaves collection paused when the viewer's plan is inactive", async () => {
    paid.mockResolvedValue(false);

    await expect(collectViewerPostAnalytics("viewer")).resolves.toBe(false);
    expect(createAnalyticsDirectory).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
  });

  it("refreshes the selected tracked note ahead of the catalog batch", async () => {
    fixtures.getTrackedContent.mockResolvedValueOnce({
      nostrEventId: "selected",
      postId: "post",
    });
    vi.mocked(collectTrackedSnapshot).mockResolvedValueOnce("snapshot");

    await expect(
      collectViewerPostAnalytics("viewer", "selected")
    ).resolves.toBe(false);

    expect(fixtures.getTrackedContent).toHaveBeenCalledWith(
      "viewer",
      "selected"
    );
    expect(collectTrackedSnapshot).toHaveBeenCalledWith(
      fixtures.source,
      fixtures.directory,
      { userId: "viewer", nostrEventId: "selected", postId: "post" },
      now,
      new Date(now.getTime() - 60_000)
    );
    expect(collect).not.toHaveBeenCalled();
  });

  it("leaves untracked events out of the selected-note refresh", async () => {
    fixtures.getTrackedContent.mockResolvedValueOnce(null);
    fixtures.directory.getSync.mockResolvedValue(null);

    await expect(
      collectViewerPostAnalytics("viewer", "other-account-event")
    ).resolves.toBe(false);

    expect(collectTrackedSnapshot).not.toHaveBeenCalled();
    expect(collect).toHaveBeenCalledOnce();
  });

  it("reports a failed collection so the page can still load stored analytics", async () => {
    fixtures.directory.getSync.mockResolvedValue(null);
    collect.mockRejectedValueOnce(new Error("upstream failed"));

    await expect(collectViewerPostAnalytics("viewer")).resolves.toBe(true);
  });

  it("runs the scheduled sweep with the configured batch and paid gate", async () => {
    fixtures.env.POST_ANALYTICS_BATCH_SIZE = "20";
    const result = {
      activeUsers: 1,
      candidates: 1,
      discovered: 0,
      snapshotted: 1,
      misses: 0,
      skipped: 0,
    };
    vi.mocked(runPostAnalyticsSweep).mockImplementationOnce(
      async (_source, _directory, options) => {
        options.onActiveAccounts?.(["active-owner"]);
        return result;
      }
    );

    await expect(runPaidPostAnalyticsSweep()).resolves.toEqual(result);
    expect(createAnalyticsDirectory).toHaveBeenCalledWith(
      isSubscriptionActiveForGating
    );
    const options = vi.mocked(runPostAnalyticsSweep).mock.lastCall?.[2];
    expect(options?.onCanonicalSnapshot).toBeTypeOf("function");
    expect(runPostAnalyticsSweep).toHaveBeenCalledWith(
      fixtures.source,
      fixtures.directory,
      {
        batchSize: 20,
        concurrency: 8,
        onCanonicalSnapshot: options?.onCanonicalSnapshot,
        onActiveAccounts: options?.onActiveAccounts,
      }
    );
    expect(collectRecentPublicationInventory).toHaveBeenCalledWith(
      ["active-owner"],
      expect.any(Date)
    );
  });

  it("uses the bounded recent queue and rechecks the paid plan before cataloguing", async () => {
    const note = {
      userId: "active",
      nostrEventId: "a".repeat(64),
      postId: "post",
      kind: 1,
      eventCreatedAt: now,
      content: "Published from SmartFlow",
      caption: null,
      media: null,
    };
    vi.mocked(listRecentUncollectedPublications).mockResolvedValueOnce([
      note,
      { ...note, userId: "paused", nostrEventId: "b".repeat(64) },
    ]);
    paid.mockImplementation(async (id) => id === "active");
    const snapshot = { status: "missing" } as const;
    vi.mocked(prefetchCanonicalSnapshots).mockResolvedValueOnce(
      new Map([[note.nostrEventId, snapshot]])
    );
    const retryBefore = new Date(+now - 270_000);
    await runRecentPostAnalyticsSweep(now);
    expect(listRecentUncollectedPublications).toHaveBeenCalledWith(
      now,
      retryBefore,
      8
    );
    expect(indexRecentPublications).toHaveBeenCalledExactlyOnceWith([note]);
    expect(prefetchCanonicalSnapshots).toHaveBeenCalledExactlyOnceWith(
      fixtures.source,
      [note],
      4
    );
    expect(collectTrackedSnapshot).toHaveBeenCalledExactlyOnceWith(
      fixtures.source,
      fixtures.directory,
      {
        userId: note.userId,
        nostrEventId: note.nostrEventId,
        postId: note.postId,
      },
      now,
      retryBefore,
      undefined,
      snapshot
    );
  });

  it("probes the first saved canonical snapshot and ignores the rest of the batch", async () => {
    const first = {
      eventId: "a".repeat(64),
      counts: {
        reactionCount: 1,
        replyCount: 0,
        repostCount: 0,
        zapCount: 0,
        zapMsats: 0n,
      },
    };
    const second = { ...first, eventId: "b".repeat(64) };
    vi.mocked(runPostAnalyticsSweep).mockImplementation(
      async (_source, _directory, options) => {
        options.onCanonicalSnapshot?.(first);
        options.onCanonicalSnapshot?.(second);
        return {
          activeUsers: 1,
          candidates: 2,
          discovered: 0,
          snapshotted: 2,
          misses: 0,
          skipped: 0,
        };
      }
    );

    await runPaidPostAnalyticsSweep();

    expect(probePostParity).toHaveBeenCalledTimes(1);
    expect(probePostParity).toHaveBeenCalledWith(first);
  });

  it("surfaces sweep failures to the scheduler", async () => {
    const error = new Error("catalog unavailable");
    vi.mocked(runPostAnalyticsSweep).mockRejectedValueOnce(error);

    await expect(runPaidPostAnalyticsSweep()).rejects.toBe(error);
  });
});
