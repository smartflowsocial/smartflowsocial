import { describe, expect, it } from "vitest";

import {
  rankPublicSupporters,
  selectWeeklyInsight,
  weeklyActivities,
  weeklyAudience,
  weeklyTotals,
  type Reply,
  type WeeklyEvidence,
} from "~/features/analytics/weekly-review";
import { weeklyWindow } from "~/features/analytics/weekly-window.server";

const window = weeklyWindow("Europe/Riga", new Date("2026-03-30T12:00:00Z"));

function evidenceFixture() {
  const reply: Reply = {
    id: "one",
    at: window.start,
    actor: "reader",
    parent: "root",
    root: "root",
    excerpt: "Reply",
    parent_excerpt: "Photo",
  };
  const lastDay = window.days[6]!.startsAt;
  const data: WeeklyEvidence = {
    pubkey: "author",
    start: window.start,
    end: window.end,
    revision: "one",
    coverage_start: window.start,
    conversations: {
      status: "covered",
      count: 3,
      items: [
        reply,
        { ...reply, id: "two", actor: "second", at: lastDay },
        { ...reply, id: "three", at: lastDay },
      ],
    },
    support: {
      status: "covered",
      count: 2,
      items: [
        {
          id: "zap-one",
          at: lastDay + 4,
          sats: 600,
          target: "profile",
          target_id: "",
        },
        {
          id: "zap-two",
          at: lastDay + 6,
          sats: 300,
          target: "work",
          target_id: "root",
        },
      ],
    },
  };
  return data;
}

function fixture() {
  return weeklyActivities(evidenceFixture(), window);
}

const covered = { conversations: true, support: true };

describe("weekly analytics", () => {
  it("ranks only deduplicated public support with a known target", () => {
    const sample = {
      id: "x",
      at: 20,
      sats: 13,
      target: "work",
      target_id: "post",
      public_sender: "reader",
    } as const;
    expect(
      rankPublicSupporters(
        [
          sample,
          sample,
          {
            ...sample,
            id: "profile",
            target: "profile",
            target_id: "",
            sats: 5,
          },
          { ...sample, id: "anonymous", public_sender: undefined, sats: 100 },
          { ...sample, id: "unknown", target: "unknown", sats: 100 },
          { ...sample, id: "self", public_sender: "owner", sats: 100 },
        ],
        "owner"
      )
    ).toEqual([{ actor: "reader", receipts: 2, sats: 18 }]);
  });

  it("uses the last completed local week across a daylight-saving transition", () => {
    expect(window.days).toHaveLength(7);
    expect(window.days.map((day) => day.label)).toEqual([
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
      "Sun",
    ]);
    expect(window.end - window.start).toBe(167 * 3600);
  });

  it("chooses sustained activity in highlights and honors the explicit focus", () => {
    const activities = fixture();
    const highlights = selectWeeklyInsight(
      activities,
      "highlights",
      [],
      covered
    );
    expect(highlights.ranked[0]).toMatchObject({
      id: "root",
      activeDays: 2,
      accounts: 2,
      events: 3,
    });
    expect(highlights.recency).toBe("support");
    expect(
      selectWeeklyInsight(activities, "support", [], covered).ranked[0]
    ).toMatchObject({ id: "support", sats: 900, activeDays: 1 });
  });

  it("skips dismissed or unverified claims and accepts a single explicitly requested receipt", () => {
    const activities = fixture();
    expect(
      selectWeeklyInsight(activities, "highlights", ["root"], covered).ranked[0]
        ?.id
    ).toBe("support");
    expect(
      selectWeeklyInsight(activities, "support", [], {
        ...covered,
        support: false,
      }).ranked[0]?.id
    ).toBe("root");
    const support = activities.find((item) => item.family === "support")!;
    expect(
      selectWeeklyInsight(
        [{ ...support, events: 1 }],
        "highlights",
        [],
        covered
      ).ranked
    ).toHaveLength(0);
    expect(
      selectWeeklyInsight([{ ...support, events: 1 }], "support", [], covered)
        .ranked[0]?.id
    ).toBe("support");
  });

  it("breaks a tie with stable identity", () => {
    const thread = fixture()[0]!;
    expect(
      selectWeeklyInsight(
        [thread, { ...thread, id: "before" }],
        "highlights",
        [],
        covered
      ).ranked[0]?.id
    ).toBe("before");
  });
  it("reconciles free daily aggregates without returning evidence rows", () => {
    const data = evidenceFixture();
    const totals = weeklyTotals(data, window);
    expect(totals).toEqual({
      conversations: "covered",
      support: "covered",
      replyDays: [1, 0, 0, 0, 0, 0, 2],
      satsDays: [0, 0, 0, 0, 0, 0, 900],
      replies: 3,
      receipts: 2,
      sats: 900,
    });
    data.support = { status: "pending", count: null, items: [] };
    expect(weeklyTotals(data, window)).toMatchObject({
      support: "pending",
      receipts: null,
      sats: null,
      satsDays: null,
    });
  });

  it("counts unique reply participants with a covered comparison week", () => {
    const current = evidenceFixture().conversations.items;
    expect(weeklyAudience(current, null)).toEqual({
      active: 2,
      returning: null,
      onlyThisWeek: null,
    });
    expect(weeklyAudience(current, current.slice(0, 1))).toEqual({
      active: 2,
      returning: 1,
      onlyThisWeek: 1,
    });
  });
});
