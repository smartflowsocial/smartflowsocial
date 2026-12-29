/**
 * Unit tests for the intended-acks observability flow.
 *
 * The user-reported "wrong 3-relay subset" perception bug came from the
 * PublishResultModal only seeing relays that the publisher actually
 * returned a result for. The fix preregisters every intended relay as a
 * PENDING ACK row before fanout, then upgrades those rows in-place as
 * results arrive. These tests pin that contract so we never silently
 * regress to the "subset" rendering.
 */

import { PublishRelayAckStatus } from "@prisma/client";
import { describe, it, expect, vi, beforeEach } from "vitest";

// Strongly-typed shapes for the Prisma calls we assert against. These mirror
// the (subset of) PublishRelayAckUncheckedCreateInput / Upsert args the
// repository hands to Prisma; typing them here lets the test reach into
// `.mock.calls[i][0]` without falling back to `any`-typed property access.
interface CreateManyArg {
  skipDuplicates: boolean;
  data: Array<{
    publishAttemptId: string;
    userId: string;
    eventId: string;
    relayUrl: string;
    status: PublishRelayAckStatus;
    receivedAt: Date | null;
  }>;
}

const mockPrisma = {
  publishRelayAck: {
    createMany: vi.fn<(arg: CreateManyArg) => Promise<{ count: number }>>(),
    updateMany: vi.fn(),
    findMany: vi.fn(),
  },
};

vi.mock("~/lib/prisma.server", () => ({
  prisma: {
    ...mockPrisma,
    $transaction: (run: (tx: typeof mockPrisma) => Promise<unknown>) =>
      run(mockPrisma),
  },
}));

describe("publish-relay-acks repository", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("persistIntendedPublishRelays writes one PENDING row per intended relay (deduped, skipDuplicates)", async () => {
    const { persistIntendedPublishRelays } =
      await import("~/features/relays/repositories/publish-relay-acks.server");

    await persistIntendedPublishRelays({
      publishAttemptId: "attempt-1",
      userId: "user-1",
      eventId: "event-1",
      intendedRelays: [
        "wss://relay.damus.io",
        "wss://relay.primal.net",
        "wss://relay.damus.io",
      ],
    });

    expect(mockPrisma.publishRelayAck.createMany).toHaveBeenCalledTimes(1);
    const call = mockPrisma.publishRelayAck.createMany.mock.calls[0]?.[0];
    if (!call) throw new Error("createMany was not called");
    expect(call.skipDuplicates).toBe(true);
    expect(call.data).toHaveLength(2);
    for (const row of call.data) {
      expect(row.status).toBe(PublishRelayAckStatus.PENDING);
      expect(row.publishAttemptId).toBe("attempt-1");
      expect(row.userId).toBe("user-1");
      expect(row.eventId).toBe("event-1");
      expect(row.receivedAt).toBeNull();
    }
  });

  it("persistIntendedPublishRelays is a no-op when intendedRelays is empty", async () => {
    const { persistIntendedPublishRelays } =
      await import("~/features/relays/repositories/publish-relay-acks.server");

    await persistIntendedPublishRelays({
      publishAttemptId: "attempt-1",
      userId: "user-1",
      eventId: "event-1",
      intendedRelays: [],
    });

    expect(mockPrisma.publishRelayAck.createMany).not.toHaveBeenCalled();
  });

  it("upgrades pending outcomes while preserving accepted and unobserved relay rows", async () => {
    const { persistPublishRelayAcks } =
      await import("~/features/relays/repositories/publish-relay-acks.server");

    await persistPublishRelayAcks({
      publishAttemptId: "attempt-1",
      userId: "user-1",
      eventId: "event-1",
      results: [
        { relay: "wss://relay.damus.io", ok: true },
        { relay: "wss://relay.primal.net", ok: false, error: "timeout" },
        { relay: "wss://nos.lol", ok: false, error: "rejected: bad sig" },
      ],
    });

    expect(mockPrisma.publishRelayAck.updateMany).toHaveBeenCalledTimes(3);
    const received =
      mockPrisma.publishRelayAck.createMany.mock.calls[0]?.[0].data[0]
        ?.receivedAt;
    expect(received).toBeInstanceOf(Date);
    const expected: Array<[string, PublishRelayAckStatus, Date | null]> = [
      ["wss://relay.damus.io", "ACCEPTED", received ?? null],
      ["wss://relay.primal.net", "TIMEOUT", null],
      ["wss://nos.lol", "FAILED", null],
    ];
    for (const [relayUrl, status, receivedAt] of expected) {
      expect(mockPrisma.publishRelayAck.updateMany).toHaveBeenCalledWith({
        where: {
          userId: "user-1",
          publishAttemptId: "attempt-1",
          eventId: "event-1",
          relayUrl,
          status: { not: "ACCEPTED" },
        },
        data: { status, receivedAt },
      });
    }
  });

  it("persistPublishRelayAcks is a no-op when the publisher returned an empty result list", async () => {
    const { persistPublishRelayAcks } =
      await import("~/features/relays/repositories/publish-relay-acks.server");

    await persistPublishRelayAcks({
      publishAttemptId: "attempt-1",
      userId: "user-1",
      eventId: "event-1",
      results: [],
    });

    expect(mockPrisma.publishRelayAck.updateMany).not.toHaveBeenCalled();
  });
});
