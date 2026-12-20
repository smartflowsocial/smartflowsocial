import { beforeEach, describe, expect, it, vi } from "vitest";

const services = vi.hoisted(() => ({
  campaign: vi.fn(),
  recipients: vi.fn(),
  markQueued: vi.fn(),
  enqueue: vi.fn(),
}));

vi.mock("~/infra/queue/queue-operations.server", () => ({
  enqueueBroadcastRecipientJob: services.enqueue,
}));
vi.mock("~/lib/prisma.server", () => ({
  prisma: {
    broadcastCampaign: { findUnique: services.campaign },
    broadcastRecipient: {
      findMany: services.recipients,
      updateMany: services.markQueued,
    },
  },
}));

import { dispatchBroadcastRecipientBatch } from "~/features/broadcast/broadcast-dispatch.server";

describe("dispatch signed broadcast recipients", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    services.campaign.mockResolvedValue({
      userId: "user",
      status: "QUEUED",
      startedAt: new Date(0),
      scheduledFor: null,
    });
    services.markQueued.mockResolvedValue({ count: 1 });
  });

  it.each(["DRAFT", "AWAITING_SIGNATURE", "CANCELLED"])(
    "does not dispatch $0 campaigns",
    async (status) => {
      services.campaign.mockResolvedValue({ status });
      await expect(dispatchBroadcastRecipientBatch("campaign")).resolves.toBe(
        false
      );
      expect(services.recipients).not.toHaveBeenCalled();
      expect(services.enqueue).not.toHaveBeenCalled();
    }
  );

  it("defers paused dispatch without enqueuing jobs", async () => {
    services.campaign.mockResolvedValue({ status: "PAUSED" });
    await expect(dispatchBroadcastRecipientBatch("campaign")).resolves.toBe(
      true
    );
    expect(services.enqueue).not.toHaveBeenCalled();
  });

  it("picks only a bounded next batch and never overwrites a worker transition", async () => {
    services.recipients.mockResolvedValue(
      Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, staggerDelayMs: i }))
    );
    services.markQueued.mockResolvedValueOnce({ count: 0 });
    await expect(dispatchBroadcastRecipientBatch("campaign")).resolves.toBe(
      true
    );
    expect(services.recipients).toHaveBeenCalledWith({
      where: { campaignId: "campaign", status: "READY" },
      select: { id: true, staggerDelayMs: true },
      orderBy: [{ staggerDelayMs: "asc" }, { id: "asc" }],
      take: 20,
    });
    expect(services.enqueue).toHaveBeenCalledTimes(20);
    expect(services.markQueued).toHaveBeenNthCalledWith(1, {
      where: { id: "r0", campaignId: "campaign", status: "READY" },
      data: { status: "QUEUED" },
    });
  });

  it("leaves a recipient ready on queue failure and retries the same dispatch", async () => {
    services.recipients.mockResolvedValue([{ id: "r1", staggerDelayMs: 0 }]);
    services.enqueue.mockRejectedValueOnce(new Error("queue unavailable"));
    await expect(dispatchBroadcastRecipientBatch("campaign")).rejects.toThrow(
      "queue unavailable"
    );
    expect(services.markQueued).not.toHaveBeenCalled();
    await expect(dispatchBroadcastRecipientBatch("campaign")).resolves.toBe(
      false
    );
    expect(services.enqueue.mock.calls[0]).toEqual(
      services.enqueue.mock.calls[1]
    );
    expect(services.markQueued).toHaveBeenCalledTimes(1);
  });
});
