import { describe, expect, it, vi } from "vitest";

import { clearAnalyticsHistory } from "~/features/analytics/data/clear-history.server";
import {
  readEngagementDays,
  saveEngagementDays,
} from "~/features/analytics/data/engagement-history.server";
import { downloadAnalyticsHistory } from "~/features/analytics/data/history-export.server";
import {
  captureEngagementHistory,
  engagementCalendarRequest,
  loadEngagementCalendar,
} from "~/features/analytics/engagement-calendar.server";
import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: vi.fn(),
}));

const now = new Date("2026-03-30T12:00:00Z");
const timezone = "Europe/Riga";
const pubkey = "8".repeat(64);
const params = new URLSearchParams({
  from: "2026-03-29",
  to: "2026-03-29",
  metric: "sats",
});
const { bounds, range } = engagementCalendarRequest(timezone, params, now);
const [start, end] = bounds as [number, number];

function capture(count: number, status: string, minutes: number) {
  return {
    captured_at: new Date(+now + minutes * 60_000).toISOString(),
    days: [{ start, end, status, count, targets: 1 }],
  };
}

describe.skipIf(
  !explicitTestDatabaseUrl(process.env) ||
    process.env["SKIP_DATABASE_TESTS"] === "true"
)("durable daily engagement", () => {
  it("uses a single paid capture lease and preserves the exact daily archive after retention", async () => {
    const owner = await prisma.user.create({
      data: { npub: `engagement-owner-${crypto.randomUUID()}` },
    });
    const other = await prisma.user.create({
      data: { npub: `engagement-other-${crypto.randomUUID()}` },
    });
    try {
      vi.mocked(nostrmashRequest).mockImplementation(async (path) => {
        const query = new URL(path, "https://nostrmash.example").searchParams;
        const edges = query.getAll("boundary").map(Number);
        const active = Number(query.get("day"));
        return {
          status: 200,
          body: {
            pubkey,
            metric: query.get("metric"),
            selected: active,
            captured_at: now.toISOString(),
            days: edges.slice(0, -1).map((edge, index) => ({
              start: edge,
              end: edges[index + 1],
              count: edge === active ? 12 : null,
              status: edge === active ? "covered" : "pending",
              targets: edge === active ? 1 : 0,
            })),
            works: [
              {
                id: "1".repeat(64),
                kind: 1,
                at: start,
                excerpt: "",
                count: 12,
              },
            ],
          },
        };
      });
      await Promise.all([
        captureEngagementHistory(owner.id, pubkey, timezone, now),
        captureEngagementHistory(owner.id, pubkey, timezone, now),
      ]);
      expect(nostrmashRequest).toHaveBeenCalledTimes(5);
      expect(
        await prisma.analyticsEngagementDay.count({
          where: { userId: owner.id },
        })
      ).toBe(5);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: owner.id } }))
          .analyticsEngagementNextCheckAt
      ).toEqual(new Date(+now + 86_400_000));
      await saveEngagementDays(
        other.id,
        pubkey,
        "sats",
        timezone,
        capture(501, "covered", 0)
      );
      await saveEngagementDays(
        owner.id,
        pubkey,
        "sats",
        timezone,
        capture(90, "observed", 3)
      );
      await saveEngagementDays(
        owner.id,
        pubkey,
        "sats",
        timezone,
        capture(14, "covered", 2)
      );
      await saveEngagementDays(
        owner.id,
        pubkey,
        "sats",
        timezone,
        capture(7, "covered", 1)
      );
      const current = await readEngagementDays(
        owner.id,
        pubkey,
        "sats",
        range.start,
        range.end
      );
      expect(current).toMatchObject([
        {
          count: 14n,
          correctedAt: new Date(capture(14, "covered", 2).captured_at),
          startAt: range.start,
          endAt: range.end,
        },
      ]);

      vi.mocked(nostrmashRequest).mockClear();
      const historical = await loadEngagementCalendar(
        owner.id,
        pubkey,
        timezone,
        params,
        new Date("2026-06-30T12:00:00Z")
      );
      expect(historical.days).toMatchObject([
        { count: 14, source: "archive", status: "covered" },
      ]);
      expect(historical.works).toBeNull();
      expect(nostrmashRequest).not.toHaveBeenCalled();
      const exported = await downloadAnalyticsHistory(owner.id).text();
      expect(exported).toContain('"type":"engagement-day"');
      expect(exported).toContain('"count":"14"');
      expect(exported).not.toContain('"count":"501"');

      expect(await clearAnalyticsHistory(owner.id)).toBe(true);
      await saveEngagementDays(
        owner.id,
        pubkey,
        "sats",
        timezone,
        capture(80, "covered", 5)
      );
      expect(
        await readEngagementDays(
          owner.id,
          pubkey,
          "sats",
          range.start,
          range.end
        )
      ).toEqual([]);
      expect(
        await readEngagementDays(
          other.id,
          pubkey,
          "sats",
          range.start,
          range.end
        )
      ).toMatchObject([{ count: 501n }]);
    } finally {
      await prisma.user.deleteMany({
        where: { id: { in: [owner.id, other.id] } },
      });
    }
  });
});
