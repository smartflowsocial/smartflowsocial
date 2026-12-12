import { describe, expect, it } from "vitest";

import { analyticsCsv } from "~/features/analytics/analytics-csv";
import {
  analyticsRange,
  retainedAnalyticsRange,
} from "~/features/analytics/analytics-range.server";
import {
  sameAgeComparison,
  type Milestone,
} from "~/features/analytics/milestones";
import {
  supportByWork,
  supportParticipants,
} from "~/features/analytics/weekly-review";

describe("content exports", () => {
  it("keeps numeric zeros and exports untrusted text as literal CSV cells", () => {
    expect(analyticsCsv([[" =1+1", 'a,"b"', null, 0, "\tcmd"]])).toBe(
      '"\' =1+1","a,""b""",,0,"\'\tcmd"\r\n'
    );
  });
});

describe("analytics date ranges", () => {
  it("includes the last local day across a daylight-saving transition", () => {
    const range = analyticsRange(
      "America/New_York",
      new URLSearchParams({
        from: "2026-03-08",
        to: "2026-03-08",
      }),
      new Date("2026-03-10T12:00Z")
    );
    expect(range.start.toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(range.end.toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(range.error).toBeNull();
  });

  it("rejects reversed dates and ranges longer than 90 local days", () => {
    const now = new Date("2026-12-01T00:00Z");
    for (const to of ["2025-12-31", "2026-04-01"]) {
      expect(
        analyticsRange(
          "UTC",
          new URLSearchParams({ from: "2026-01-01", to }),
          now
        ).error
      ).toBeTruthy();
    }
  });

  it("carries a completed week through a local daylight-saving change", () => {
    const now = new Date("2026-03-16T12:00Z");
    const week = analyticsRange(
      "America/New_York",
      new URLSearchParams("period=2026-03-02"),
      now
    );
    expect(week.from).toBe("2026-03-02");
    expect(week.to).toBe("2026-03-08");
    expect(week.start.toISOString()).toBe("2026-03-02T05:00:00.000Z");
    expect(week.end.toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(
      analyticsRange(
        "America/New_York",
        new URLSearchParams("period=2026-03-02&from=2026-03-04&to=2026-03-05"),
        now
      ).from
    ).toBe("2026-03-04");
  });

  it("keeps the dates of a selected week outside raw retention", () => {
    const range = retainedAnalyticsRange(
      "UTC",
      new URLSearchParams("period=2026-02-02"),
      new Date("2026-04-06T09:00Z")
    );
    expect(range.outsideRetention).toBe(true);
    expect(range.range).toMatchObject({
      from: "2026-02-02",
      to: "2026-02-08",
    });
    expect(range.range.error).toContain("retained history");
  });
});

describe("same-age performance", () => {
  const subject: Milestone = {
    id: "subject",
    created_at: 20_000_000,
    hours: 24,
    covered: true,
    captured_at: "2026-01-01T01:00Z",
    format: "image",
    replies: 12,
    reactions: 0,
    reposts: 0,
    zaps: 0,
    sats: 0,
  };

  it("requires ten covered earlier notes and deduplicates their measurements", () => {
    const sample = Array.from({ length: 10 }, (_, index) => ({
      ...subject,
      id: `peer-${index}`,
      created_at: subject.created_at - index - 1,
      replies: index + 1,
    }));
    const earlier = sample[0]!;
    const data: Milestone[] = [
      subject,
      ...sample,
      earlier,
      { ...earlier, id: "week", hours: 168 },
      { ...earlier, id: "text", format: "text" },
      { ...earlier, id: "unknown", covered: false },
      { ...earlier, id: "new", created_at: subject.created_at + 1 },
      { ...earlier, id: "old", created_at: subject.created_at - 91 * 86_400 },
    ];
    expect(
      sameAgeComparison(data, subject.id, 24, "replies", false)
    ).toMatchObject({
      peers: sample,
      typical: 5.5,
      lower: 3.25,
      upper: 7.75,
    });
    expect(
      sameAgeComparison(
        [subject, ...sample.slice(1)],
        subject.id,
        24,
        "replies",
        false
      )?.typical
    ).toBeNull();
    expect(
      sameAgeComparison(
        [{ ...subject, covered: false }, ...sample],
        subject.id,
        24,
        "replies",
        false
      )?.typical
    ).toBeNull();
  });
});

describe("support attribution", () => {
  it("includes anonymous sats in concentration without counting anonymous identities", () => {
    const publicZap = {
      id: "one",
      at: 1,
      target: "profile" as const,
      target_id: "",
      sats: 10,
      public_sender: "sender",
    };
    const anonymous = {
      ...publicZap,
      id: "private",
      sats: 80,
      public_sender: undefined,
    };
    expect(
      supportParticipants(
        [publicZap, { ...publicZap, id: "two" }, anonymous],
        [publicZap, anonymous]
      )
    ).toEqual({ accounts: 1, returning: 1, largestShare: 0.8 });
  });

  it("keeps receipts and sender counts separate for each work", () => {
    const receipt = {
      id: "one",
      at: 1,
      target: "work" as const,
      target_id: "work-a",
      sats: 10,
      public_sender: "sender",
    };
    const data = [
      receipt,
      { ...receipt, id: "two", sats: 20 },
      {
        ...receipt,
        id: "three",
        target_id: "work-b",
        public_sender: undefined,
      },
    ];
    expect(supportByWork(data, true)).toEqual([
      {
        id: "work-a",
        sats: 30,
        receipts: 2,
        supporters: 1,
        returning: null,
        largestShare: 2 / 3,
      },
      {
        id: "work-b",
        sats: 10,
        receipts: 1,
        supporters: 0,
        returning: null,
        largestShare: 1,
      },
    ]);
    expect(supportByWork(data, false)[0]?.supporters).toBeNull();
  });

  it("uses the covered prior week across content and profile and suppresses small splits", () => {
    const receipts = Array.from({ length: 10 }, (_, index) => ({
      id: `receipt-${index}`,
      at: 1,
      target: "work" as const,
      target_id: "work-a",
      sats: 100,
      public_sender: `sender-${index}`,
    }));
    const previous = receipts.slice(0, 5).map((receipt) => ({
      ...receipt,
      target: "profile" as const,
      target_id: "",
    }));
    const anonymous = {
      ...receipts[0]!,
      id: "anonymous",
      sats: 1000,
      public_sender: undefined,
    };
    const current = [...receipts, anonymous, { ...receipts[0]!, id: "repeat" }];
    expect(supportByWork(current, true, previous)[0]).toMatchObject({
      receipts: 12,
      sats: 2100,
      supporters: 10,
      returning: 5,
      largestShare: 1000 / 2100,
    });
    expect(
      supportByWork(current, true, previous.slice(0, 4))[0]?.returning
    ).toBeNull();
    expect(
      supportByWork(current, true, receipts.slice(0, 6))[0]?.returning
    ).toBeNull();
    expect(supportByWork(current, true, [])[0]?.returning).toBe(0);
    expect(supportByWork(current, false, previous)[0]?.returning).toBeNull();
  });
});
