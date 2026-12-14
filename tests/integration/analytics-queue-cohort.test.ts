import { describe, expect, it } from "vitest";

import { loadContentCohort } from "~/features/analytics/content-cohort.server";
import { clearAnalyticsHistory } from "~/features/analytics/data/clear-history.server";
import { loadPublishingAnalytics } from "~/features/analytics/publishing-analytics.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

const pubkey = "a".repeat(64);
const otherPubkey = "b".repeat(64);
const day = 86_400_000;
const publishedAt = new Date("2026-03-01T10:00:00Z");
const event = "f".repeat(64);

describe.skipIf(
  !explicitTestDatabaseUrl(process.env) ||
    process.env["SKIP_DATABASE_TESTS"] === "true"
)("private Analytics queue comparisons", () => {
  it("uses only covered, exact-age checkpoints from the creator's queue", async () => {
    const owner = await prisma.user.create({
      data: { npub: `queue-owner-${crypto.randomUUID()}` },
    });
    const other = await prisma.user.create({
      data: { npub: `queue-other-${crypto.randomUUID()}` },
    });

    try {
      const makeQueue = (userId: string, name: string) =>
        prisma.queueType.create({ data: { userId, name, scheduleConfig: {} } });
      const queue = await makeQueue(owner.id, "Morning notes");
      const separateQueue = await makeQueue(owner.id, "Evening notes");
      const foreignQueue = await makeQueue(other.id, "Private elsewhere");

      const fixtures = [
        { id: event, daysEarlier: 0, replies: 32 },
        ...Array.from({ length: 13 }, (_, index) => ({
          id: (index + 1).toString(16).padStart(64, "0"),
          daysEarlier: index === 0 ? 90 : index + 1,
          replies: index,
        })),
        { id: "c".repeat(64), daysEarlier: 4, missing: true },
        { id: "d".repeat(64), daysEarlier: 5, uncovered: true },
        { id: "e".repeat(64), daysEarlier: 6, pubkey: otherPubkey },
        { id: "1".repeat(64), daysEarlier: 8, hours: 168 },
        { id: "2".repeat(64), daysEarlier: 10, queueId: separateQueue.id },
        { id: "3".repeat(64), daysEarlier: 11, userId: other.id },
        { id: "4".repeat(64), daysEarlier: 12, queueId: foreignQueue.id },
        { id: "5".repeat(64), daysEarlier: 91 },
        { id: "6".repeat(64), daysEarlier: -1 },
        { id: "7".repeat(64), daysEarlier: 7, earlyCapture: true },
        { id: "8".repeat(64), daysEarlier: 8, postKind: "REPLY" as const },
      ];
      for (const fixture of fixtures) {
        const userId = fixture.userId ?? owner.id;
        const timestamp = new Date(+publishedAt - fixture.daysEarlier * day);
        const post = await prisma.post.create({
          data: {
            userId,
            queueTypeId: fixture.queueId ?? queue.id,
            nostrEventId: fixture.id,
            publishedAt: timestamp,
            currentState: "PUBLISHED",
            postKind: fixture.postKind ?? "POST",
            ...(fixture.replies === 12
              ? { nostrEvent: { tags: [["content-warning"]] } }
              : {}),
          },
        });
        await prisma.trackedAuthorEvent.create({
          data: {
            userId,
            nostrEventId: fixture.id,
            kind: 1,
            eventCreatedAt: timestamp,
            postId: post.id,
            contentExcerpt: `Note ${fixture.replies ?? "with no covered checkpoint"}`,
          },
        });
        if (fixture.missing) continue;
        await prisma.analyticsContentCheckpoint.create({
          data: {
            userId,
            pubkey: fixture.pubkey ?? pubkey,
            eventId: fixture.id,
            hours: fixture.hours ?? 24,
            format: "text",
            publishedAt: timestamp,
            capturedAt: new Date(
              +timestamp + (fixture.earlyCapture ? 1 : 7 * day)
            ),
            covered: !fixture.uncovered,
            counts: {
              replies: fixture.replies ?? 200,
              reactions: 0,
              reposts: 0,
              zaps: 0,
              sats: 0,
            },
          },
        });
      }

      const params = new URLSearchParams({ event, format: "queue" });
      const data = await loadContentCohort(owner.id, pubkey, params);
      expect(data.queueName).toBe("Morning notes");
      expect(data.cohort).toMatchObject({
        subject_value: 32,
        eligible: 13,
        excluded_uncovered: 5,
        lower_quartile: 3,
        median: 6,
        upper_quartile: 9,
        next_cursor: "12",
      });
      expect(data.cohort?.items.map((item) => item.value)).toEqual([
        12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
      ]);
      expect(data.previews[(13).toString(16).padStart(64, "0")]).toMatchObject({
        caption: "",
        warning: "Sensitive content",
      });
      params.set("cursor", "12");
      const secondPage = await loadContentCohort(owner.id, pubkey, params);
      expect(secondPage.cohort?.items.map((item) => item.value)).toEqual([0]);
      expect(secondPage.cohort?.next_cursor).toBeUndefined();
      await expect(
        loadContentCohort(other.id, otherPubkey, params)
      ).rejects.toHaveProperty("status", 404);
      await expect(
        loadContentCohort(
          owner.id,
          pubkey,
          new URLSearchParams({ event: "4".repeat(64), format: "queue" })
        )
      ).rejects.toHaveProperty("status", 404);

      await clearAnalyticsHistory(owner.id);
      expect(await loadContentCohort(owner.id, pubkey, params)).toMatchObject({
        cohort: {
          subject_value: null,
          eligible: 0,
          excluded_uncovered: 0,
          median: null,
        },
      });
    } finally {
      // Remove the deliberately cross-account fixture before cascading users.
      await prisma.post.deleteMany({
        where: { userId: { in: [owner.id, other.id] } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: [owner.id, other.id] } },
      });
    }
  });

  it("reports article versions and consistent first-day queue cohorts", async () => {
    const owner = await prisma.user.create({
      data: { npub: `queue-analytics-${crypto.randomUUID()}` },
    });
    try {
      const queue = await prisma.queueType.create({
        data: { userId: owner.id, name: "Evening", scheduleConfig: {} },
      });
      const works = Array.from({ length: 22 }, (_, index) => ({
        eventId: (index + 200).toString(16).padStart(64, "0"),
        recycled: index >= 10 && index < 21,
        article: index === 21,
        covered: index !== 20,
      }));
      await prisma.analyticsQueuePublication.createMany({
        data: works.map(({ eventId, recycled, article }) => ({
          userId: owner.id,
          eventId,
          kind: article ? 30023 : 1,
          queueId: queue.id,
          queueName: "Evening",
          publishedAt,
          recycled,
        })),
      });
      await prisma.analyticsContentCheckpoint.createMany({
        data: works.map(({ eventId, article, recycled, covered }) => ({
          userId: owner.id,
          pubkey,
          eventId,
          hours: 24,
          format: article ? "article" : "image",
          publishedAt,
          capturedAt: new Date(+publishedAt + day),
          covered,
          counts: { reactions: recycled ? 16 : 6, replies: 0, reposts: 0 },
        })),
      });
      const { queuePerformance } = await loadPublishingAnalytics(
        owner.id,
        "Europe/Riga",
        new URLSearchParams({ from: "2026-03-01", to: "2026-03-03" }),
        new Date("2026-03-04T10:00:00Z"),
        pubkey
      );
      expect(
        queuePerformance.find((row) => row.format === "image")
      ).toMatchObject({
        published: 21,
        measured: 20,
        originalsMeasured: 10,
        reuseMeasured: 10,
        originalsMedian: 6,
        reuseMedian: 16,
      });
      expect(
        queuePerformance.find((row) => row.format === "article")
      ).toMatchObject({
        published: 1,
        measured: 1,
        interactions: null,
      });
    } finally {
      await prisma.user.delete({ where: { id: owner.id } });
    }
  });
});
