import type { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { loadPublishingAnalytics } from "~/features/analytics/publishing-analytics.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

const start = new Date("2026-03-28T22:00:00Z");
const end = new Date("2026-03-29T21:00:00Z");
const now = new Date("2026-03-29T20:50:00Z");
const event = "a".repeat(64);
const offset = (date: Date, minutes: number) =>
  new Date(+date + minutes * 60_000);

describe.skipIf(
  !explicitTestDatabaseUrl(process.env) ||
    process.env["SKIP_DATABASE_TESTS"] === "true"
)("Analytics queue reliability", () => {
  it("follows the same due slots across a short local day and scopes exact evidence", async () => {
    const owner = await prisma.user.create({
      data: { npub: `delivery-owner-${crypto.randomUUID()}` },
    });
    const other = await prisma.user.create({
      data: { npub: `delivery-other-${crypto.randomUUID()}` },
    });

    try {
      const makeQueue = (userId: string, name: string) =>
        prisma.queueType.create({ data: { userId, name, scheduleConfig: {} } });
      const queue = await makeQueue(owner.id, "Morning notes");
      const foreign = await makeQueue(other.id, "Private elsewhere");
      const makePost = (data: Partial<Prisma.PostUncheckedCreateInput> = {}) =>
        prisma.post.create({
          data: {
            caption: "Saved due slot",
            scheduledAtUtc: start,
            currentState: "PUBLISHED",
            publishedAt: offset(start, 15),
            ...data,
            userId: data.userId ?? owner.id,
          },
        });
      const exact = await makePost({
        caption: "Published at the threshold",
        queueTypeId: queue.id,
        nostrEventId: event,
      });
      await prisma.trackedAuthorEvent.create({
        data: {
          userId: owner.id,
          nostrEventId: event,
          kind: 1,
          postId: exact.id,
        },
      });
      await makePost({ queueTypeId: queue.id, publishedAt: null });
      const failed = await makePost({
        queueTypeId: queue.id,
        currentState: "FAILED",
        dependencyMode: "attached",
        parentScheduledActionId: exact.id,
        publishedAt: null,
      });
      await makePost({ queueTypeId: queue.id, currentState: "PUBLISHING" });
      await makePost({
        queueTypeId: queue.id,
        currentState: "SCHEDULED",
        queueHoldStatus: "NEEDS_RESIGN_AFTER_QUEUE_RESUME",
      });
      await makePost({
        scheduledAtUtc: offset(now, -15),
        queueTypeId: queue.id,
        currentState: "SCHEDULED",
        publishedAt: null,
      });
      // These timestamps establish the local half-open interval and the due cutoff.
      await makePost({ scheduledAtUtc: offset(start, -1) });
      await makePost({ scheduledAtUtc: end });
      await makePost({ scheduledAtUtc: offset(now, 1) });
      await makePost({ scheduledAtUtc: null });
      await makePost({ currentState: "DRAFT" });
      await makePost({ currentState: "CANCELLED" });
      await makePost({ userId: other.id, queueTypeId: foreign.id });
      // A stale association cannot reveal another account's queue name or ID.
      await makePost({ queueTypeId: foreign.id });
      const article = await prisma.longFormPost.create({
        data: {
          userId: owner.id,
          queueTypeId: queue.id,
          scheduledAtUtc: start,
          currentState: "PUBLISHED",
          publishedAt: new Date(+offset(start, 15) + 1),
        },
      });
      const failedArticle = await prisma.longFormPost.create({
        data: {
          userId: owner.id,
          queueTypeId: queue.id,
          scheduledAtUtc: start,
          currentState: "FAILED",
        },
      });

      const query = new URLSearchParams({
        from: "2026-03-29",
        to: "2026-03-29",
      });
      const load = () =>
        loadPublishingAnalytics(owner.id, "Europe/Riga", query, now);
      const view = await load();
      expect(view.delivery.totals).toEqual({
        "on-time": 2,
        late: 1,
        "timing-unavailable": 1,
        failed: 2,
        overdue: 1,
        held: 1,
        waiting: 1,
      });
      expect(view.delivery.matches).toBe(9);
      expect(
        view.delivery.items.find(({ outcome }) => outcome === "held")
          ?.publishedAt
      ).toBeNull();
      expect(view.delivery.groups.map(({ name }) => name)).toEqual([
        "Morning notes",
        "Without a queue",
      ]);
      expect(
        view.delivery.items.find(({ id }) => id === exact.id)?.href
      ).toContain(event);
      expect(
        view.delivery.items.find(({ id }) => id === failed.id)?.href
      ).toContain("mode=edit_follow_up");
      expect(
        view.delivery.items.find(({ id }) => id === failedArticle.id)?.href
      ).toContain("type=article");

      query.set("deliveryQueue", queue.id);
      query.set("deliveryOutcome", "late");
      query.set("deliveryPage", "0.5");
      expect((await load()).delivery).toMatchObject({
        page: 1,
        matches: 1,
        items: [{ id: article.id, kind: "article", outcome: "late" }],
      });
      query.set("deliveryQueue", foreign.id);
      expect((await load()).delivery).toMatchObject({ matches: 0, items: [] });
    } finally {
      await prisma.post.deleteMany({
        where: { userId: { in: [owner.id, other.id] } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: [owner.id, other.id] } },
      });
    }
  });
});
