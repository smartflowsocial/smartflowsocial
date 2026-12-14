import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  claimWeeklyHistoryCheck,
  findWeeklyReview,
  saveWeeklyReview,
} from "~/features/analytics/data/weekly-review-store.server";
import { recoverWeeklyHistory } from "~/features/analytics/weekly-history.server";
import { recoverMissingPerformance } from "~/features/analytics/weekly-performance.server";
import type { ReviewWindow } from "~/features/analytics/weekly-review";
import {
  earlierWeeklyWindows,
  weeklyWindow,
} from "~/features/analytics/weekly-window.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/analytics/data/weekly-review-store.server", () => ({
  claimWeeklyHistoryCheck: vi.fn(),
  findWeeklyReview: vi.fn(),
  saveWeeklyReview: vi.fn(),
}));
vi.mock("~/features/analytics/weekly-performance.server", () => ({
  recoverMissingPerformance: vi.fn(),
}));
vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const pubkey = "a".repeat(64);
const now = new Date("2026-04-06T09:00:00Z");
const current = weeklyWindow("Europe/Riga", now);
const [last, earlier, oldest] = earlierWeeklyWindows(current, 3) as [
  ReviewWindow,
  ReviewWindow,
  ReviewWindow,
];
const floor = earlier.start - 1;
const covered = { status: "covered", count: 0, items: [] };
const pending = { status: "pending", count: null, items: [] };

function fixture(start: number, end: number, retainedFrom = floor) {
  return {
    pubkey,
    start,
    end,
    revision: "b".repeat(64),
    coverage_start: retainedFrom,
    conversations: covered,
    support: covered,
    measurement: {
      source: "nostrmash",
      dictionary_version: "1",
      projection_version: "weekly-v3",
    },
    measured_at: now.toISOString(),
    coverage: {
      retained_from: retainedFrom,
      conversations_reason: "indexed_scope_confirmed",
      support_reason: "indexed_scope_confirmed",
    },
  };
}

function serve(
  transform = (body: ReturnType<typeof fixture>): unknown => body
) {
  vi.mocked(nostrmashRequest).mockImplementation(async (path) => {
    const url = new URL(path, "https://nostrmash.invalid");
    const start = Number(url.searchParams.get("start"));
    const end = Number(url.searchParams.get("end"));
    return { status: 200, body: transform(fixture(start, end)) };
  });
}

function requestedStarts() {
  return vi
    .mocked(nostrmashRequest)
    .mock.calls.map(([path]) =>
      Number(
        new URL(path, "https://nostrmash.invalid").searchParams.get("start")
      )
    );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(claimWeeklyHistoryCheck).mockResolvedValue(true);
  vi.mocked(findWeeklyReview).mockResolvedValue(null);
  vi.mocked(recoverMissingPerformance).mockResolvedValue(0);
  serve();
});

describe("retained weekly history", () => {
  it("checks the oldest eligible hole first and limits the worker to one week", async () => {
    const result = await recoverWeeklyHistory(
      "user",
      pubkey,
      current,
      now,
      floor
    );
    expect(result).toEqual({
      status: "done",
      checked: 1,
      recovered: 1,
      failed: 0,
    });
    expect(requestedStarts()).toEqual([earlier.start]);
    expect(oldest.start).toBeLessThan(floor);
    expect(saveWeeklyReview).toHaveBeenCalledWith(
      "user",
      earlier,
      expect.objectContaining({ pubkey }),
      now
    );
  });

  it("uses the current source cutoff and preserves local DST week boundaries", async () => {
    expect((last.end - last.start) / 3600).toBe(167);
    const result = await recoverWeeklyHistory("user", pubkey, current, now);
    expect(result.recovered).toBe(2);
    expect(requestedStarts()).toEqual([
      current.start,
      earlier.start,
      last.start,
    ]);
    expect(nostrmashRequest).toHaveBeenLastCalledWith(
      expect.stringContaining(`start=${last.start}&end=${last.end}`),
      { timeoutMs: 2300 }
    );
  });

  it("can recover performance counts when conversation and support evidence is unavailable", async () => {
    vi.mocked(nostrmashRequest).mockResolvedValue(null);
    vi.mocked(recoverMissingPerformance).mockResolvedValue(2);
    const result = await recoverWeeklyHistory("user", pubkey, current, now);
    expect(result).toMatchObject({ status: "done", performanceRecovered: 2 });
    expect(recoverMissingPerformance).toHaveBeenCalledWith("user", pubkey, [
      last,
      earlier,
      oldest,
    ]);
  });

  it("does not fetch when another manual or worker check owns the account", async () => {
    vi.mocked(claimWeeklyHistoryCheck).mockResolvedValue(false);
    expect(
      await recoverWeeklyHistory("user", pubkey, current, now)
    ).toMatchObject({
      status: "busy",
    });
    expect(nostrmashRequest).not.toHaveBeenCalled();
  });

  it("keeps a saved covered family if the other family is late and coverage regresses", async () => {
    const prior = fixture(earlier.start, earlier.end);
    vi.mocked(findWeeklyReview).mockImplementation(async (_id, window) =>
      window.start === earlier.start
        ? {
            id: "history",
            userId: "user",
            isDetailed: true,
            timezone: earlier.timezone,
            startAt: new Date(earlier.start * 1000),
            endAt: new Date(earlier.end * 1000),
            revision: prior.revision,
            checkedAt: new Date(+now - 2 * 86400_000),
            capturedAt: new Date(+now - 2 * 86400_000),
            findingDecision: null,
            findingDecidedAt: null,
            evidence: {
              ...prior,
              support: pending,
              coverage: {
                ...prior.coverage,
                support_reason: "projection_pending",
              },
            },
          }
        : null
    );
    serve((body) => ({
      ...body,
      conversations: pending,
      coverage: {
        ...body.coverage,
        conversations_reason: "projection_pending",
      },
    }));
    await recoverWeeklyHistory("user", pubkey, current, now);
    expect(saveWeeklyReview).toHaveBeenCalledTimes(1);
    expect(saveWeeklyReview).toHaveBeenCalledWith(
      "user",
      last,
      expect.anything(),
      now
    );
  });

  it("rejects foreign evidence and avoids writing when a week expires during collection", async () => {
    serve((body) =>
      body.start === current.start
        ? body
        : body.start === earlier.start
          ? {
              ...body,
              coverage_start: body.start + 1,
              conversations: pending,
              support: pending,
              coverage: {
                retained_from: body.start + 1,
                conversations_reason: "outside_retention",
                support_reason: "outside_retention",
              },
            }
          : { ...body, pubkey: "c".repeat(64) }
    );
    expect(await recoverWeeklyHistory("user", pubkey, current, now)).toEqual({
      status: "done",
      checked: 1,
      recovered: 0,
      failed: 1,
    });
    expect(saveWeeklyReview).not.toHaveBeenCalled();
  });
});
