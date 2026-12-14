import { describe, expect, it } from "vitest";

import { parseFollowerActivity } from "~/features/analytics/follower-activity.server";

const pubkey = "a".repeat(64);
const bucket = {
  weekday: 1,
  hour: 9,
  occurrences: 4,
  observed: 4,
  active: 12,
  status: "covered",
};
const capture = {
  pubkey,
  timezone: "Europe/Riga",
  measured_at: "2026-03-09T08:00:00Z",
  start: 1770559200,
  end: 1773007200,
  followers: 2159,
  limited: false,
  activity_scope: "posting_sample",
  sample_size: 256,
  buckets: [bucket],
};

describe("follower activity snapshots", () => {
  it("preserves source scope, membership observation time and withheld activity", () => {
    const data = {
      ...capture,
      buckets: [
        bucket,
        { ...bucket, hour: 12, status: "suppressed", active: null },
      ],
    };
    expect(parseFollowerActivity(data, pubkey, capture.timezone)).toEqual(data);
    expect(
      parseFollowerActivity(data, "b".repeat(64), capture.timezone)
    ).toBeNull();
    expect(parseFollowerActivity(data, pubkey, "UTC")).toBeNull();
  });

  it("rejects active counts in withheld cells and duplicate or undersampled coverage", () => {
    for (const buckets of [
      [bucket, bucket],
      [{ ...bucket, status: "suppressed" }],
      [{ ...bucket, occurrences: 2 }],
    ]) {
      expect(
        parseFollowerActivity({ ...capture, buckets }, pubkey, capture.timezone)
      ).toBeNull();
    }
    expect(
      parseFollowerActivity(
        { ...capture, sample_size: 3000 },
        pubkey,
        capture.timezone
      )
    ).toBeNull();
  });
});
