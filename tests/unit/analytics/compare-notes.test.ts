import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadNoteComparison } from "~/features/analytics/compare-notes.server";
import {
  readContentMilestones,
  readContentPostAge,
} from "~/features/analytics/content-insights.server";
import {
  getTrackedContent,
  listContentPage,
} from "~/features/analytics/data/content-catalog.server";

vi.mock("~/features/analytics/content-insights.server", () => ({
  readContentMilestones: vi.fn(),
  readContentPostAge: vi.fn(),
}));
vi.mock("~/features/analytics/data/content-catalog.server", () => ({
  getTrackedContent: vi.fn(),
  listContentPage: vi.fn(),
}));

const author = "a".repeat(64);
const first = "b".repeat(64);
const second = "c".repeat(64);
const another = "d".repeat(64);
const scopedUser = "test-user";
const date = new Date("2026-03-01T04:30:00Z");

function tracked(id: string) {
  return {
    id,
    nostrEventId: id,
    userId: scopedUser,
    kind: 1,
    eventCreatedAt: date,
    discoveredAt: date,
    contentExcerpt: `Source ${id}`,
    postId: null,
    lastSnapshotAttemptAt: null,
    firstIndexedAt: null,
    firstCanonicalSnapshotAt: null,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listContentPage).mockResolvedValue([
    tracked(first),
    tracked(second),
  ]);
  vi.mocked(getTrackedContent).mockResolvedValue(null);
  vi.mocked(readContentMilestones).mockResolvedValue([]);
});

const params = (left: string, right: string) =>
  new URLSearchParams({ left, right, metric: "reactions" });

const point = (hour: number, reactions: number, covered: boolean) => ({
  hour,
  reactions,
  covered,
  replies: 0,
  reposts: 0,
  zaps: 0,
  sats: 0,
});

function curve(id: string, points: Array<ReturnType<typeof point>>) {
  return {
    series: {
      id,
      created_at: date.getTime() / 1000,
      format: "text" as const,
      captured_at: date.toISOString(),
      points,
    },
    peers: [],
  };
}

describe("two-note comparisons", () => {
  it("joins the same ages without zero filling gaps or using the second note's later age", async () => {
    vi.mocked(readContentPostAge)
      .mockResolvedValueOnce(
        curve(first, [point(1, 3, true), point(2, 0, false)])
      )
      .mockResolvedValueOnce(
        curve(second, [point(1, 7, false), point(2, 8, true)])
      );
    const result = await loadNoteComparison(
      scopedUser,
      author,
      params(first, second)
    );
    expect(result.comparison?.slice(0, 3)).toMatchObject([
      { hour: 1, value: 3, covered: true, second: 7, secondCovered: false },
      { hour: 2, value: null, second: 8, secondCovered: true },
      { hour: 3, value: null, second: null },
    ]);
    expect(vi.mocked(readContentPostAge).mock.calls).toEqual([
      [author, first],
      [author, second],
    ]);
  });

  it("rejects duplicates and unowned or malformed selections before contacting NostrMash", async () => {
    for (const selection of [
      params(first, first),
      params(first, another),
      params(first, "note?bad"),
    ]) {
      const result = await loadNoteComparison(scopedUser, author, selection);
      expect(result.error).toBeTruthy();
      expect(result.comparison).toBeNull();
    }
    expect(readContentPostAge).not.toHaveBeenCalled();
    expect(readContentMilestones).not.toHaveBeenCalled();
    expect(getTrackedContent).toHaveBeenCalledExactlyOnceWith(
      scopedUser,
      another
    );
  });

  it("allows a creator to reopen a shareable older selection from their own catalog", async () => {
    vi.mocked(getTrackedContent).mockResolvedValue({
      ...tracked(another),
      post: null,
    });
    vi.mocked(readContentPostAge).mockResolvedValue(null);
    const result = await loadNoteComparison(
      scopedUser,
      author,
      params(first, another)
    );
    expect(result.right).toBe(another);
    expect(result.notes.map((note) => note.id)).toContain(another);
    expect(result.comparison).toHaveLength(48);
  });
});
