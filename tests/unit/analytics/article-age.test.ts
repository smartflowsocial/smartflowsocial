import { beforeEach, expect, it, vi } from "vitest";

import {
  readContentMilestones,
  readContentPostAge,
} from "~/features/analytics/content-insights.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const creator = "a".repeat(64);
const revision = "1".repeat(64);
const older = "2".repeat(64);
const capture = "2026-12-10T12:00:00Z";
const correction = "2026-12-10T10:00:00Z";
const values = {
  covered: true,
  replies: 1,
  reactions: 3,
  reposts: 0,
  sats: 23,
  zaps: 1,
};

beforeEach(() => vi.resetAllMocks());

it("queries the exact revision and excludes other editions from its checkpoints", async () => {
  const point = {
    corrected_at: correction,
    format: "article",
    created_at: 1700000000,
    captured_at: capture,
    hours: 24,
    ...values,
  };
  vi.mocked(nostrmashRequest).mockResolvedValue({
    status: 200,
    body: {
      pubkey: creator,
      selected: revision,
      items: [
        { ...point, id: revision },
        { ...point, id: older },
      ],
    },
  });
  expect(await readContentMilestones(creator, revision, 30023)).toMatchObject([
    { id: revision, format: "article", reactions: 3, corrected_at: correction },
  ]);
  expect(nostrmashRequest).toHaveBeenLastCalledWith(
    expect.stringContaining(`event=${revision}&kind=30023`),
    expect.anything()
  );
  expect(await readContentMilestones(creator, revision)).toEqual([]);
});

it("shows an article curve without treating past revisions as comparable posts", async () => {
  const series = {
    id: revision,
    format: "article",
    created_at: 1700000000,
    captured_at: capture,
    points: [{ hour: 24, ...values }],
  };
  vi.mocked(nostrmashRequest).mockResolvedValue({
    status: 200,
    body: {
      pubkey: creator,
      series: { ...series, corrected_at: correction },
      peers: [{ ...series, id: older, created_at: 1699999990 }],
    },
  });
  expect(await readContentPostAge(creator, revision, 30023)).toEqual({
    series: { ...series, corrected_at: correction },
    peers: [],
  });
  expect(await readContentPostAge(creator, revision)).toBeNull();
});
