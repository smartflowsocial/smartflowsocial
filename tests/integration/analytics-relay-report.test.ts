import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { readPublishingEvidence } from "~/features/analytics/data/publishing-analytics.server";
import { loadRelayReport } from "~/features/analytics/relay-report.server";
import { prisma } from "~/lib/prisma.server";
import { explicitTestDatabaseUrl } from "~/lib/test-database-target";

const mocks = vi.hoisted(() => ({
  lookup: vi.fn(),
  previews: vi.fn().mockResolvedValue({}),
}));
vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: mocks.lookup,
}));
vi.mock("~/features/analytics/content-preview.server", () => ({
  readContentPreviews: mocks.previews,
}));

const account = { pubkey: "a".repeat(64), timezone: "Europe/Riga" };
const event = "b".repeat(64);
const unpublished = "c".repeat(64);
const relayUrl = "wss://relay.example/feed?access=private-relay-options";
const start = new Date("2026-03-28T22:00:00Z");
const end = new Date("2026-03-29T21:00:00Z");
const receivedAt = new Date("2026-03-29T04:05:00Z");
const now = new Date("2026-03-30T12:00:00Z");

describe.skipIf(
  !explicitTestDatabaseUrl(process.env) ||
    process.env["SKIP_DATABASE_TESTS"] === "true"
)("Publishing Analytics relay report", () => {
  it("reconciles an exact relay's attempts and checks public evidence only for an owned visible attempt", async () => {
    const owner = await prisma.user.create({
      data: { npub: `relay-report-owner-${crypto.randomUUID()}` },
    });
    const other = await prisma.user.create({
      data: { npub: `relay-report-other-${crypto.randomUUID()}` },
    });
    try {
      const fixtureId = crypto.randomUUID();
      const ack = (
        id: string,
        overrides: Partial<Prisma.PublishRelayAckUncheckedCreateInput> = {}
      ) =>
        prisma.publishRelayAck.create({
          data: {
            id: `${fixtureId}-${id}`,
            userId: owner.id,
            relayUrl,
            publishAttemptId: `${fixtureId}-attempt-${id}`,
            eventId: event,
            status: "ACCEPTED",
            createdAt: start,
            ...overrides,
          },
        });
      await Promise.all(
        Array.from({ length: 13 }, (_, index) =>
          ack(`accepted-${index}`, { receivedAt })
        )
      );
      const failed = await ack("failed", {
        status: "FAILED",
        createdAt: new Date("2026-03-29T03:00:00Z"),
      });
      const privateAttempt = await ack("private", {
        eventId: unpublished,
        status: "FAILED",
      });
      await ack("nonpublic-accepted", {
        eventId: unpublished,
        relayUrl: "wss://members-only.example",
      });
      await ack("timed-out", { status: "TIMEOUT" });
      await ack("outside", { createdAt: end });
      const foreign = await ack("foreign", {
        userId: other.id,
        eventId: unpublished,
      });
      await ack("different-path", { relayUrl: "wss://relay.example/other" });
      await prisma.trackedAuthorEvent.create({
        data: { userId: owner.id, nostrEventId: event, kind: 1 },
      });
      await prisma.postPerformanceLatest.create({
        data: {
          userId: owner.id,
          nostrEventId: event,
          countSource: "NOSTRMASH",
          missingFromIndex: false,
          checkedAt: receivedAt,
        },
      });

      const summary = await readPublishingEvidence(owner.id, start, end);
      const link = summary.relays.find(
        ({ relay, status }) =>
          relay === "wss://relay.example/feed" && status === "FAILED"
      );
      expect(link).toMatchObject({ count: 2 });
      expect(link?.id).toBe(failed.id);

      const params = new URLSearchParams({
        relay: failed.id,
        from: "2026-03-29",
        to: "2026-03-29",
      });
      const open = () => loadRelayReport(owner.id, account, params, now);
      const first = await open();
      expect(first).toMatchObject({
        total: 16,
        label: "wss://relay.example/feed",
        totals: { ACCEPTED: 13, FAILED: 2, TIMEOUT: 1 },
      });
      expect(first.items).toHaveLength(12);
      expect(JSON.stringify(first)).not.toContain("private-relay-options");
      params.set("relayOutcome", "ACCEPTED");
      params.set("relayPage", "2");
      expect((await open()).items).toMatchObject([
        { receivedAt: receivedAt.toISOString(), status: "ACCEPTED" },
      ]);

      params.set("relayPage", "1.5");
      params.set("relayOutcome", "FAILED");
      params.set("sightingAttempt", privateAttempt.id);
      const privateReport = await open();
      expect(privateReport.sighting).toBeNull();
      expect(privateReport.items).toMatchObject([
        { id: failed.id, canCheck: true },
        { id: privateAttempt.id, canCheck: false },
      ]);
      expect(mocks.lookup).not.toHaveBeenCalled();
      expect(mocks.previews).toHaveBeenLastCalledWith(account.pubkey, [event]);

      params.set("sightingAttempt", failed.id);
      const observedAt = "2026-03-29T02:05:00Z";
      mocks.lookup.mockResolvedValueOnce({
        status: 200,
        body: {
          event_id: event,
          seen_on: [
            {
              relay_url: "wss://relay.example/other",
              seen_at: "2026-03-29T05:00:00Z",
            },
            { relay_url: "wss://RELAY.example/feed/", seen_at: observedAt },
          ],
        },
      });
      expect((await open()).sighting).toMatchObject({
        attemptId: failed.id,
        seenAt: observedAt,
        available: true,
        beforeRecorded: true,
      });
      expect(mocks.lookup).toHaveBeenLastCalledWith(
        `/api/v1/events/${event}/seen-on`,
        { timeoutMs: 1800 }
      );
      mocks.lookup.mockResolvedValueOnce({
        status: 200,
        body: { event_id: event, seen_on: [] },
      });
      expect((await open()).sighting).toMatchObject({
        available: true,
        seenAt: null,
      });
      mocks.lookup.mockResolvedValueOnce({ status: 503, body: {} });
      expect((await open()).sighting).toMatchObject({
        available: false,
        seenAt: null,
      });

      params.set("relay", foreign.id);
      await expect(open()).rejects.toHaveProperty("status", 404);
      expect(mocks.lookup).toHaveBeenCalledTimes(3);
    } finally {
      await prisma.user.deleteMany({
        where: { id: { in: [owner.id, other.id] } },
      });
    }
  });
});
