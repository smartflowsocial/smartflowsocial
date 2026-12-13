import {
  BroadcastCampaignStatus,
  BroadcastRecipientStatus,
} from "@prisma/client";

import { appendBroadcastEventLog } from "~/features/broadcast/broadcast-activity-log.server";
import { looksSpammyMessage } from "~/features/broadcast/broadcast-guardrails.server";
import {
  atOrOverCap,
  exceedsCap,
} from "~/features/payments/entitlements/deployment-mode";
import { getEffectivePlanEntitlements } from "~/features/payments/entitlements/deployment-mode.server";
import { cancelBroadcastRecipientJob } from "~/infra/queue";
import { prisma } from "~/lib/prisma.server";
import { validateSignedEventCryptographically } from "~/lib/validation/nostr-cryptographic.server";

import {
  BroadcastActionError,
  countBroadcastRecipientsFinalizedToday,
  getPlanContext,
  MSG_CAMPAIGN_NOT_FOUND,
  MSG_FOLLOWERS_AUDIENCE_REMOVED,
  toSignedEventShape,
} from "./broadcast-actions-shared.server";
import { clearBroadcastAudienceCheckpoint } from "./broadcast-audience-checkpoint-data.server";
import { broadcastAudienceDecisionLeaseMs } from "./broadcast-audience-checkpoint.server";
import {
  readCampaignRecipientSelection,
  resolveRecipientsForCampaign,
} from "./broadcast-recipients.server";
import type {
  CreateBroadcastDraftInput,
  FinalizeBroadcastInput,
} from "./broadcast-types";

export async function createBroadcastDraft(
  userId: string,
  input: CreateBroadcastDraftInput
): Promise<{ id: string }> {
  const { limits } = await getPlanContext(userId);
  if (!limits.allowedAudienceTypes.length) {
    throw new BroadcastActionError("Broadcasts require a paid plan", "PLAN");
  }
  if (!limits.allowedAudienceTypes.includes(input.audienceType)) {
    throw new BroadcastActionError(
      "This audience type is not available on your plan",
      "AUDIENCE"
    );
  }
  if (
    input.deliveryMode !== "BEST_COMPATIBILITY" &&
    !limits.allowAdvancedDelivery
  ) {
    throw new BroadcastActionError(
      "Advanced delivery requires a higher plan",
      "PLAN"
    );
  }
  if (input.sendStrategy === "STAGGERED" && !limits.allowStaggered) {
    throw new BroadcastActionError(
      "Staggered sending is not available on your plan",
      "PLAN"
    );
  }
  let scheduledFor: Date | null = null;
  if (input.scheduledForIso) {
    if (!limits.allowSchedule) {
      throw new BroadcastActionError(
        "Scheduling is not available on your plan",
        "PLAN"
      );
    }
    scheduledFor = new Date(input.scheduledForIso);
    if (Number.isNaN(scheduledFor.getTime())) {
      throw new BroadcastActionError("Invalid schedule time", "VALIDATION");
    }
  }

  const id = await prisma.$transaction(async (tx) => {
    const row = await tx.broadcastCampaign.create({
      data: {
        userId,
        name: input.name,
        status: BroadcastCampaignStatus.DRAFT,
        audienceType: input.audienceType,
        messageBody: input.messageBody,
        deliveryMode: input.deliveryMode,
        sendStrategy: input.sendStrategy,
        scheduledFor,
        customNpubLines: input.customNpubLines,
        parseSnapshotJson:
          input.parseSnapshotJson === undefined
            ? undefined
            : (input.parseSnapshotJson as object),
        exclusionRulesJson:
          input.exclusionRulesJson === undefined
            ? undefined
            : (input.exclusionRulesJson as object),
      },
    });
    await appendBroadcastEventLog(
      {
        campaignId: row.id,
        eventType: "draft_created",
        message: "Draft created",
      },
      { tx }
    );
    return row.id;
  });
  return { id };
}

function validateSignedRecipientBatch(
  campaignId: string,
  pending: ReadonlyArray<{
    id: string;
    campaignId: string;
    recipientPubkey: string;
  }>,
  batches: FinalizeBroadcastInput["recipients"],
  sessionPubkeyHex: string
) {
  if (pending.length !== batches.length) {
    throw new BroadcastActionError(
      "Recipient batch must include every pending recipient exactly once",
      "VALIDATION"
    );
  }
  const remaining = new Map(pending.map((row) => [row.id, row]));
  const signedEventIds = new Set<string>();
  return batches.map((batch) => {
    const row = remaining.get(batch.recipientId);
    if (row?.campaignId !== campaignId) {
      throw new BroadcastActionError("Invalid recipient id", "VALIDATION");
    }
    remaining.delete(row.id);
    if (!toSignedEventShape(batch.signedEvent)) {
      throw new BroadcastActionError("Invalid signed event", "VALIDATION");
    }
    const signedEventId = batch.signedEvent.id.toLowerCase();
    if (signedEventIds.has(signedEventId)) {
      throw new BroadcastActionError(
        "Each recipient must have a distinct signed event",
        "VALIDATION"
      );
    }
    signedEventIds.add(signedEventId);
    let ev;
    try {
      ev = validateSignedEventCryptographically(batch.signedEvent);
    } catch {
      throw new BroadcastActionError("Invalid signed event", "VALIDATION");
    }
    if (ev.pubkey.toLowerCase() !== sessionPubkeyHex.toLowerCase()) {
      throw new BroadcastActionError("Signed event pubkey mismatch", "PUBKEY");
    }
    if (ev.kind !== 4) {
      throw new BroadcastActionError(
        "Only kind 4 DMs supported in V1",
        "VALIDATION"
      );
    }
    const pTag = ev.tags.find((t) => t[0] === "p");
    if (pTag?.[1]?.toLowerCase() !== row.recipientPubkey.toLowerCase()) {
      throw new BroadcastActionError(
        "DM p tag does not match recipient",
        "PTAG"
      );
    }
    return { row, ev, batch };
  });
}

export async function finalizeBroadcastCampaign(
  userId: string,
  sessionPubkeyHex: string,
  input: FinalizeBroadcastInput
): Promise<{ enqueued: number }> {
  const { limits, planType } = await getPlanContext(userId);
  if (!getEffectivePlanEntitlements(planType).canSendBroadcast) {
    throw new BroadcastActionError(
      "Broadcast sending is available on paid plans.",
      "PLAN"
    );
  }
  const campaign = await prisma.broadcastCampaign.findFirst({
    where: { id: input.campaignId, userId },
    include: { recipients: true },
  });
  if (!campaign) {
    throw new BroadcastActionError(MSG_CAMPAIGN_NOT_FOUND, "NOT_FOUND");
  }
  if (
    campaign.status !== BroadcastCampaignStatus.DRAFT &&
    campaign.status !== BroadcastCampaignStatus.AWAITING_SIGNATURE
  ) {
    throw new BroadcastActionError("Campaign already finalized", "STATE");
  }
  if (looksSpammyMessage(campaign.messageBody)) {
    throw new BroadcastActionError(
      "Message looks repetitive; revise before sending",
      "SPAM"
    );
  }

  if (limits.maxDailyBroadcastRecipients != null) {
    const usedToday = await countBroadcastRecipientsFinalizedToday(userId);
    if (
      exceedsCap(
        usedToday + input.recipients.length,
        limits.maxDailyBroadcastRecipients
      )
    ) {
      throw new BroadcastActionError(
        `Daily broadcast recipient limit exceeded (max ${String(
          limits.maxDailyBroadcastRecipients
        )} signed sends per UTC day).`,
        "LIMIT"
      );
    }
  }

  if (limits.maxConcurrentActiveCampaigns != null) {
    const activeOthers = await prisma.broadcastCampaign.count({
      where: {
        userId,
        archivedAt: null,
        id: { not: input.campaignId },
        status: {
          in: [
            BroadcastCampaignStatus.SCHEDULED,
            BroadcastCampaignStatus.QUEUED,
            BroadcastCampaignStatus.SENDING,
            BroadcastCampaignStatus.PAUSED,
          ],
        },
      },
    });
    if (atOrOverCap(activeOthers, limits.maxConcurrentActiveCampaigns)) {
      throw new BroadcastActionError(
        `Too many active broadcasts (max ${String(
          limits.maxConcurrentActiveCampaigns
        )}). Cancel or finish one before starting another.`,
        "LIMIT"
      );
    }
  }

  const scheduledUnix = campaign.scheduledFor
    ? Math.floor(campaign.scheduledFor.getTime() / 1000)
    : 0;

  const pendingRecipients = campaign.recipients.filter(
    (r) => r.status === BroadcastRecipientStatus.PENDING
  );
  const validated = validateSignedRecipientBatch(
    campaign.id,
    pendingRecipients,
    input.recipients,
    sessionPubkeyHex
  );
  const staggerMs =
    campaign.sendStrategy === "STAGGERED"
      ? 800 + Math.floor(Math.random() * 400)
      : 0;

  if (
    campaign.audienceType === "FOLLOWERS" ||
    campaign.audienceType === "FOLLOWING"
  ) {
    throw new BroadcastActionError(
      "Choose Mutuals or an explicit audience before sending this draft.",
      "AUDIENCE"
    );
  }
  const selection = await readCampaignRecipientSelection(
    campaign,
    sessionPubkeyHex.toLowerCase()
  );
  function requireCurrentDecision() {
    if (
      selection.decision &&
      performance.now() >=
        selection.decision.startedAt + broadcastAudienceDecisionLeaseMs
    )
      throw new BroadcastActionError(
        "The audience check expired before the signed draft could commit. Retry finalization.",
        "GRAPH_CACHE"
      );
  }
  const current = new Set(selection.included);
  if (
    current.size !== pendingRecipients.length ||
    pendingRecipients.some(
      (recipient) => !current.has(recipient.recipientPubkey.toLowerCase())
    )
  ) {
    throw new BroadcastActionError(
      "The locally indexed audience changed. Resolve and review the recipients again before sending.",
      "GRAPH_CACHE"
    );
  }
  const finalizedAt = new Date();
  const newStatus =
    scheduledUnix > Math.floor(finalizedAt.getTime() / 1000)
      ? BroadcastCampaignStatus.SCHEDULED
      : BroadcastCampaignStatus.QUEUED;

  await prisma.$transaction(async (tx) => {
    requireCurrentDecision();
    if (selection.decision) await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
    const updated = await tx.broadcastCampaign.updateMany({
      where: {
        id: campaign.id,
        userId,
        status: campaign.status,
        updatedAt: campaign.updatedAt,
        archivedAt: null,
      },
      data: {
        status: newStatus,
        queuedCount: validated.length,
        startedAt:
          newStatus === BroadcastCampaignStatus.QUEUED ? finalizedAt : null,
      },
    });
    if (updated.count !== 1) {
      throw new BroadcastActionError(
        "The draft changed while checking the audience. Review and sign the current draft again.",
        "GRAPH_CACHE"
      );
    }
    for (const [index, { row, ev, batch }] of validated.entries()) {
      const prepared = await tx.broadcastRecipient.updateMany({
        where: {
          id: row.id,
          campaignId: campaign.id,
          status: BroadcastRecipientStatus.PENDING,
        },
        data: {
          signedEvent: ev as object,
          giftWraps: batch.giftWraps
            ? (batch.giftWraps as object[])
            : undefined,
          publishRelays: batch.publishRelays ?? [],
          staggerDelayMs: staggerMs * index,
          status: BroadcastRecipientStatus.READY,
        },
      });
      if (prepared.count !== 1) {
        throw new BroadcastActionError(
          "The signed recipients changed",
          "STATE"
        );
      }
    }
    if (
      campaign.audienceType === "CUSTOM" ||
      campaign.audienceType === "MUTUALS"
    )
      await clearBroadcastAudienceCheckpoint(tx, campaign.id);
    await tx.outboxEvent.create({
      data: {
        eventType: "BROADCAST_DISPATCH_REQUESTED",
        aggregateType: "BroadcastCampaign",
        aggregateId: campaign.id,
        idempotencyKey: `broadcast-dispatch-${campaign.id}`,
        payload: {},
      },
    });
    await appendBroadcastEventLog(
      {
        campaignId: campaign.id,
        eventType: "finalized",
        message: "Signed events and dispatch request committed",
        metadataJson: {
          count: validated.length,
          ...(selection.decision && {
            relationshipAsOf: selection.decision.asOf,
          }),
        },
      },
      { tx }
    );
    requireCurrentDecision();
  });

  return { enqueued: validated.length };
}

export async function cancelBroadcastCampaign(
  userId: string,
  campaignId: string
): Promise<void> {
  const campaign = await prisma.broadcastCampaign.findFirst({
    where: { id: campaignId, userId },
    include: { recipients: { select: { id: true, status: true } } },
  });
  if (!campaign) {
    throw new BroadcastActionError(MSG_CAMPAIGN_NOT_FOUND, "NOT_FOUND");
  }
  const terminal: BroadcastCampaignStatus[] = [
    BroadcastCampaignStatus.COMPLETED,
    BroadcastCampaignStatus.COMPLETED_WITH_FAILURES,
    BroadcastCampaignStatus.CANCELLED,
    BroadcastCampaignStatus.FAILED,
  ];
  if (terminal.includes(campaign.status)) {
    return;
  }

  for (const r of campaign.recipients) {
    if (
      r.status === BroadcastRecipientStatus.QUEUED ||
      r.status === BroadcastRecipientStatus.READY
    ) {
      await cancelBroadcastRecipientJob(campaignId, r.id);
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.broadcastCampaign.update({
      where: { id: campaignId },
      data: {
        status: BroadcastCampaignStatus.CANCELLED,
        cancelledAt: new Date(),
      },
    });
    if (
      campaign.audienceType === "CUSTOM" ||
      campaign.audienceType === "MUTUALS"
    )
      await clearBroadcastAudienceCheckpoint(tx, campaignId);
  });
  await appendBroadcastEventLog({
    campaignId,
    eventType: "cancelled",
    message: "Campaign cancelled by user",
  });
}

export async function deleteBroadcastDraft(
  userId: string,
  campaignId: string
): Promise<void> {
  const campaign = await prisma.broadcastCampaign.findFirst({
    where: { id: campaignId, userId },
  });
  if (!campaign) {
    throw new BroadcastActionError(MSG_CAMPAIGN_NOT_FOUND, "NOT_FOUND");
  }
  if (
    campaign.status !== BroadcastCampaignStatus.DRAFT &&
    campaign.status !== BroadcastCampaignStatus.AWAITING_SIGNATURE
  ) {
    throw new BroadcastActionError("Only drafts can be deleted", "STATE");
  }
  await prisma.broadcastCampaign.delete({ where: { id: campaignId } });
}

export async function archiveBroadcastCampaign(
  userId: string,
  campaignId: string
): Promise<void> {
  const campaign = await prisma.broadcastCampaign.findFirst({
    where: { id: campaignId, userId },
  });
  if (!campaign) {
    throw new BroadcastActionError(MSG_CAMPAIGN_NOT_FOUND, "NOT_FOUND");
  }
  await prisma.broadcastCampaign.update({
    where: { id: campaignId },
    data: { archivedAt: new Date() },
  });
}

export async function unarchiveBroadcastCampaign(
  userId: string,
  campaignId: string
): Promise<void> {
  const campaign = await prisma.broadcastCampaign.findFirst({
    where: { id: campaignId, userId },
  });
  if (!campaign) {
    throw new BroadcastActionError(MSG_CAMPAIGN_NOT_FOUND, "NOT_FOUND");
  }
  await prisma.broadcastCampaign.update({
    where: { id: campaignId },
    data: { archivedAt: null },
  });
}

export async function duplicateBroadcastCampaign(
  userId: string,
  campaignId: string
): Promise<{ id: string }> {
  const src = await prisma.broadcastCampaign.findFirst({
    where: { id: campaignId, userId },
  });
  if (!src) {
    throw new BroadcastActionError(MSG_CAMPAIGN_NOT_FOUND, "NOT_FOUND");
  }
  if (src.audienceType === "FOLLOWING") {
    throw new BroadcastActionError(
      "The “Following” audience is no longer available. Create a new broadcast using Mutuals or a custom list of accounts that follow you.",
      "AUDIENCE"
    );
  }
  if (src.audienceType === "FOLLOWERS") {
    throw new BroadcastActionError(MSG_FOLLOWERS_AUDIENCE_REMOVED, "AUDIENCE");
  }
  const row = await prisma.broadcastCampaign.create({
    data: {
      userId,
      name: `${src.name} (copy)`,
      status: BroadcastCampaignStatus.DRAFT,
      audienceType: src.audienceType,
      messageBody: src.messageBody,
      deliveryMode: src.deliveryMode,
      sendStrategy: src.sendStrategy,
      scheduledFor: null,
      customNpubLines: src.customNpubLines,
      parseSnapshotJson: src.parseSnapshotJson ?? undefined,
      exclusionRulesJson: src.exclusionRulesJson ?? undefined,
      duplicatedFromId: src.id,
    },
  });
  await appendBroadcastEventLog({
    campaignId: row.id,
    eventType: "draft_created",
    message: "Duplicated from another broadcast",
    metadataJson: { sourceCampaignId: src.id },
  });
  return { id: row.id };
}

export async function retryBroadcastFailedRecipients(
  userId: string,
  campaignId: string
): Promise<{ id: string }> {
  const src = await prisma.broadcastCampaign.findFirst({
    where: { id: campaignId, userId },
    include: {
      recipients: {
        where: { status: BroadcastRecipientStatus.FAILED },
        select: { recipientPubkey: true },
      },
    },
  });
  if (!src) {
    throw new BroadcastActionError(MSG_CAMPAIGN_NOT_FOUND, "NOT_FOUND");
  }
  if (src.recipients.length === 0) {
    throw new BroadcastActionError("No failed recipients to retry", "STATE");
  }
  const { id } = await createBroadcastDraft(userId, {
    name: `Retry: ${src.name}`,
    audienceType: "CUSTOM",
    customNpubLines: src.recipients.map((r) => r.recipientPubkey),
    messageBody: src.messageBody,
    deliveryMode: src.deliveryMode,
    sendStrategy: src.sendStrategy,
  });
  await resolveRecipientsForCampaign(userId, id);
  await appendBroadcastEventLog({
    campaignId: id,
    eventType: "retry_draft_created",
    message: `Retry draft for ${String(src.recipients.length)} failed recipient(s)`,
    metadataJson: { sourceCampaignId: src.id },
  });
  return { id };
}
