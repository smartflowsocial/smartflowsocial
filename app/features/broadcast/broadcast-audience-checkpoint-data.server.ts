import type { BroadcastCampaign, Prisma } from "@prisma/client";

import { prisma } from "~/lib/prisma.server";

export type BroadcastDraftRevision = Pick<
  BroadcastCampaign,
  "id" | "userId" | "status" | "updatedAt"
>;

export async function readBroadcastAudienceCheckpoint(
  draft: BroadcastDraftRevision,
  audience: "CUSTOM" | "MUTUALS" = "CUSTOM"
) {
  const rows = await prisma.$queryRaw<Array<{ checkpoint: unknown }>>`
    SELECT "relationshipCheckpoint" AS checkpoint FROM "BroadcastCampaign"
    WHERE id = ${draft.id} AND "userId" = ${draft.userId}
      AND "updatedAt" = ${draft.updatedAt} AND status::text = ${draft.status}
      AND status IN ('DRAFT', 'AWAITING_SIGNATURE')
      AND "audienceType"::text = ${audience} AND "archivedAt" IS NULL
  `;
  return rows[0];
}

export async function saveBroadcastAudienceCheckpoint(
  draft: BroadcastDraftRevision,
  checkpointRevision: string,
  checkpoint: object | null,
  audience: "CUSTOM" | "MUTUALS" = "CUSTOM"
) {
  const data = checkpoint === null ? null : JSON.stringify(checkpoint);
  const updated = await prisma.$executeRaw`
    UPDATE "BroadcastCampaign" SET "relationshipCheckpoint" = ${data}::jsonb
    WHERE id = ${draft.id} AND "userId" = ${draft.userId}
      AND "updatedAt" = ${draft.updatedAt} AND status::text = ${draft.status}
      AND status IN ('DRAFT', 'AWAITING_SIGNATURE')
      AND "audienceType"::text = ${audience} AND "archivedAt" IS NULL
      AND COALESCE("relationshipCheckpoint"->>'revision', '') = ${checkpointRevision}
  `;
  return updated === 1;
}

export async function clearBroadcastAudienceCheckpoint(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  campaignId: string
) {
  await tx.$executeRaw`
    UPDATE "BroadcastCampaign" SET "relationshipCheckpoint" = NULL
    WHERE id = ${campaignId} AND "relationshipCheckpoint" IS NOT NULL
  `;
}
