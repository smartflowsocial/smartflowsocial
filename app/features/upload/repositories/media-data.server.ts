/**
 * Media, MediaAsset, MediaVariant data access. All prisma usage for upload media confined here.
 */

import type { MediaAssetStatus, MediaVariantStatus } from "@prisma/client";

import {
  AccountDeletionInProgressError,
  ownedObjectIdentityFromUrl,
  RejectedUploadCleanupUnrecordedError,
} from "~/features/user/account-object-cleanup";
import { rememberRejectedOwnedObject } from "~/features/user/data/account-object-cleanup.server";
import { lockAccountForWrite } from "~/features/user/data/account-write-lock.server";
import { prisma } from "~/lib/prisma.server";

function accountIsGone(error: unknown): boolean {
  return (
    error instanceof AccountDeletionInProgressError ||
    (typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "P2003")
  );
}

// --- Media (media.server.ts)
export async function createMedia(data: {
  userId: string;
  url: string;
  sha256?: string | null;
  size?: number | null;
  mimeType?: string | null;
  provider: string;
}) {
  try {
    return await prisma.$transaction(async (tx) => {
      await lockAccountForWrite(tx, data.userId);
      return tx.media.create({
        data: {
          userId: data.userId,
          url: data.url,
          sha256: data.sha256 ?? null,
          size: data.size ?? null,
          mimeType: data.mimeType ?? null,
          provider: data.provider,
        },
      });
    });
  } catch (error) {
    if (accountIsGone(error)) {
      await compensateRejectedUpload(error, data.userId, data.url);
    }
    throw error;
  }
}

async function compensateRejectedUpload(
  error: unknown,
  userId: string,
  url: string
): Promise<void> {
  try {
    await rememberRejectedOwnedObject(userId, url);
  } catch (compensationError) {
    if (
      compensationError instanceof RejectedUploadCleanupUnrecordedError &&
      compensationError.origin === undefined
    ) {
      compensationError.origin = error;
    }
    throw compensationError;
  }
}

export async function findMediaByUserAndUrl(userId: string, url: string) {
  return prisma.media.findFirst({
    where: { userId, url },
    select: {
      id: true,
      mimeType: true,
      size: true,
      sha256: true,
      provider: true,
    },
  });
}

export async function findMediaManyByUser(
  userId: string,
  options: { skip: number; take: number; provider?: string }
) {
  const where: { userId: string; provider?: string } = { userId };
  if (options.provider) where.provider = options.provider;
  return prisma.media.findMany({
    where,
    orderBy: { createdAt: "desc" },
    skip: options.skip,
    take: options.take,
  });
}

export async function aggregateMediaByUser(
  userId: string,
  options?: { provider?: string }
) {
  const where: { userId: string; provider?: string } = { userId };
  if (options?.provider) where.provider = options.provider;
  return prisma.media.aggregate({
    where,
    _count: { id: true },
    _sum: { size: true },
  });
}

export async function aggregateCanonicalOwnedBytes(userId: string) {
  const aggregate = await prisma.media.aggregate({
    where: {
      userId,
      OR: [{ provider: "S3" }, { provider: { startsWith: "BLOSSOM" } }],
    },
    _sum: { size: true },
  });
  return BigInt(aggregate._sum.size ?? 0);
}

export async function removeHostedMediaFromLibrary(
  mediaId: string,
  userId: string
) {
  return prisma.media.deleteMany({
    where: { id: mediaId, userId, provider: "BLOSSOM_SFS" },
  });
}

// --- MediaAsset (media-ingest, media-processing, media-readiness)
export async function findMediaAssetByUserAndSha256(
  userId: string,
  sha256: string
) {
  return prisma.mediaAsset.findFirst({
    where: { userId, sha256 },
    select: { id: true },
  });
}

export async function createMediaAsset(data: {
  userId: string;
  status: string;
  sourceMimeType: string;
  sourceBytes: number;
  sha256: string | null;
  sourceProvider: string;
}) {
  return prisma.$transaction(async (tx) => {
    await lockAccountForWrite(tx, data.userId);
    return tx.mediaAsset.create({
      data: { ...data, status: data.status as MediaAssetStatus },
    });
  });
}

export async function findMediaAssetById(assetId: string) {
  return prisma.mediaAsset.findUnique({
    where: { id: assetId },
    include: {
      variants: {
        where: { variantKind: "original" },
        orderBy: { createdAt: "asc" },
        take: 1,
      },
    },
  });
}

export async function updateMediaAssetStatus(
  assetId: string,
  data: { status: string; errorReason?: string | null; lastProcessedAt?: Date }
) {
  return prisma.mediaAsset.update({
    where: { id: assetId },
    data: {
      ...data,
      status: data.status as MediaAssetStatus,
    },
  });
}

export async function findMediaAssetsByIds(assetIds: string[]) {
  if (assetIds.length === 0) return [];
  return prisma.mediaAsset.findMany({
    where: { id: { in: assetIds } },
    select: { id: true, status: true },
  });
}

// --- MediaVariant (media-delivery, media-processing)
export async function findMediaDelivery(assetId: string, kind: string) {
  return prisma.mediaAsset.findUnique({
    where: { id: assetId },
    select: {
      userId: true,
      user: { select: { npub: true } },
      sha256: true,
      status: true,
      variants: {
        where: { status: "ready", variantKind: { in: [kind, "original"] } },
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
        select: { url: true, provider: true, variantKind: true },
      },
    },
  });
}

export function findPublishedMediaReferences(userId: string, url: string) {
  return prisma.$queryRaw<Array<{ signedEvent: unknown }>>`
    SELECT "signedEvent"
      FROM "Post"
     WHERE "userId" = ${userId} AND "publishedAt" IS NOT NULL
       AND strpos("signedEvent"::text, ${url}) > 0
    UNION ALL
    SELECT "signedEvent"
      FROM "LongFormPost"
     WHERE "userId" = ${userId} AND "publishedAt" IS NOT NULL
       AND strpos("signedEvent"::text, ${url}) > 0
    LIMIT 16
  `;
}

export async function findMediaVariantByAssetKindProviderUrl(
  assetId: string,
  variantKind: string,
  provider: string,
  url: string
) {
  return prisma.mediaVariant.findFirst({
    where: { assetId, variantKind, provider, url },
    select: { id: true },
  });
}

export async function createMediaVariant(data: {
  assetId: string;
  variantKind: string;
  mimeType?: string | null;
  bytes?: number | null;
  url: string;
  provider: string;
  isPrimary: boolean;
  status: string;
}) {
  try {
    return await prisma.$transaction(async (tx) => {
      const asset = await tx.mediaAsset.findUnique({
        where: { id: data.assetId },
        select: { userId: true },
      });
      if (!asset) throw new AccountDeletionInProgressError();
      await lockAccountForWrite(tx, asset.userId);
      return tx.mediaVariant.create({
        data: {
          assetId: data.assetId,
          variantKind: data.variantKind,
          mimeType: data.mimeType ?? "",
          bytes: data.bytes ?? 0,
          url: data.url,
          provider: data.provider,
          isPrimary: data.isPrimary,
          status: data.status as MediaVariantStatus,
        },
      });
    });
  } catch (error) {
    const owner = ownedObjectIdentityFromUrl(data.url)?.userId;
    if (accountIsGone(error) && owner) {
      await compensateRejectedUpload(error, owner, data.url);
    }
    throw error;
  }
}

export async function updateMediaVariant(
  variantId: string,
  data: { status?: string }
) {
  return prisma.mediaVariant.update({
    where: { id: variantId },
    data:
      data.status !== undefined
        ? { status: data.status as MediaVariantStatus }
        : {},
  });
}
