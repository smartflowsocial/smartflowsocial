/**
 * Media metadata service (Blossom uploads).
 * The app owns metadata; Blossom owns storage.
 */

import {
  aggregateCanonicalOwnedBytes,
  createMedia as createMediaRow,
  removeHostedMediaFromLibrary as removeHostedMediaRow,
  findMediaByUserAndUrl,
  findMediaManyByUser,
  aggregateMediaByUser,
} from "../repositories/media-data.server";

import { blossomMediaUrl } from "./media-url.server";

export interface CreateMediaParams {
  userId: string;
  url: string;
  sha256?: string | null;
  size?: number | null;
  mimeType?: string | null;
  provider: string;
}

export async function createMedia(data: CreateMediaParams) {
  return createMediaRow(data);
}

export async function createMediaIfMissing(data: CreateMediaParams) {
  const existing = await findMediaByUserAndUrl(data.userId, data.url);
  if (existing) {
    return { id: existing.id, created: false };
  }
  const created = await createMediaRow(data);
  return { id: created.id, created: true };
}

export async function listMediaForUser(
  userId: string,
  options: { skip: number; take: number; provider?: string }
) {
  const rows = await findMediaManyByUser(userId, options);
  return rows.filter(
    (row) =>
      row.provider !== "BLOSSOM_SFS" ||
      blossomMediaUrl(row.url, row.sha256, row.provider) !== null
  );
}

export async function getMediaAggregateForUser(
  userId: string,
  options?: { provider?: string }
) {
  return aggregateMediaByUser(userId, options);
}

export async function getCanonicalOwnedBytesForUser(
  userId: string
): Promise<bigint> {
  return aggregateCanonicalOwnedBytes(userId);
}

export async function removeHostedMediaFromLibrary(
  mediaId: string,
  userId: string
): Promise<boolean> {
  const result = await removeHostedMediaRow(mediaId, userId);
  return result.count > 0;
}
