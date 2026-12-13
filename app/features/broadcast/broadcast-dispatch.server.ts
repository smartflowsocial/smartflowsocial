import {
  BroadcastCampaignStatus,
  BroadcastRecipientStatus,
} from "@prisma/client";

import { enqueueBroadcastRecipientJob } from "~/infra/queue/queue-operations.server";
import { prisma } from "~/lib/prisma.server";

const DISPATCH_BATCH_SIZE = 20;

const dispatchableCampaigns: readonly BroadcastCampaignStatus[] = [
  BroadcastCampaignStatus.SCHEDULED,
  BroadcastCampaignStatus.QUEUED,
  BroadcastCampaignStatus.SENDING,
];

export function isBroadcastDispatchable(status: BroadcastCampaignStatus) {
  return dispatchableCampaigns.includes(status);
}

/** Forward explicitly finalized signed recipients. The worker never evaluates
 * eligibility or finalizes a draft. The existing stable queue key makes the
 * enqueue/update boundary safe to replay. */
export async function dispatchBroadcastRecipientBatch(
  campaignId: string
): Promise<boolean> {
  const campaign = await prisma.broadcastCampaign.findUnique({
    where: { id: campaignId },
    select: { userId: true, status: true, scheduledFor: true, startedAt: true },
  });
  if (!campaign) return false;
  if (campaign.status === BroadcastCampaignStatus.PAUSED) return true;
  if (!isBroadcastDispatchable(campaign.status)) return false;

  const ready = await prisma.broadcastRecipient.findMany({
    where: { campaignId, status: BroadcastRecipientStatus.READY },
    select: { id: true, staggerDelayMs: true },
    orderBy: [{ staggerDelayMs: "asc" }, { id: "asc" }],
    take: DISPATCH_BATCH_SIZE,
  });
  const start = campaign.scheduledFor ?? campaign.startedAt;
  for (const recipient of ready) {
    const now = Date.now();
    const deliverAt =
      (start?.getTime() ?? now) + (recipient.staggerDelayMs ?? 0);
    await enqueueBroadcastRecipientJob({
      campaignId,
      recipientId: recipient.id,
      userId: campaign.userId,
      scheduledForUnix: 0,
      additionalDelayMs: Math.max(0, deliverAt - now),
    });
    await prisma.broadcastRecipient.updateMany({
      where: {
        id: recipient.id,
        campaignId,
        status: BroadcastRecipientStatus.READY,
      },
      data: { status: BroadcastRecipientStatus.QUEUED },
    });
  }
  return ready.length === DISPATCH_BATCH_SIZE;
}
