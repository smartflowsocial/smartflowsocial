import { verifyEvent } from "nostr-tools";

import { loadUploadProviderSettings } from "~/features/user";
import { nostrAdapter } from "~/lib/nostr-adapter.server";
import { signedEventSchema } from "~/lib/validation/schemas/nostr-events.schemas";

import {
  findMediaDelivery,
  findPublishedMediaReferences,
} from "../repositories/media-data.server";
import { ownedS3MediaUrl } from "../s3.server";

import {
  blossomMediaUrl,
  inspectExternalBlossomObject,
} from "./media-url.server";

function mentionsMediaUrl(text: string, url: string): boolean {
  const links = text.match(/https:\/\/[^\s<>"\])]+/g) ?? [];
  return links.some((link) => link.replace(/[,.!?]+$/, "") === url);
}

async function isPublishedMediaReference(
  userId: string,
  npub: string,
  url: string
) {
  const pubkey = nostrAdapter.decodeNpub(npub);
  if (!pubkey) return false;
  const references = await findPublishedMediaReferences(userId, url);
  return references.some(({ signedEvent }) => {
    const event = signedEventSchema.safeParse(signedEvent);
    return (
      event.success &&
      event.data.pubkey === pubkey &&
      verifyEvent({ ...event.data }) &&
      (mentionsMediaUrl(event.data.content, url) ||
        event.data.tags.some((tag) =>
          tag.some((value) => mentionsMediaUrl(value, url))
        ))
    );
  });
}

export async function resolveMediaDelivery(
  assetId: string,
  viewerId: string | undefined,
  variantKind: string,
  routeUrl: string
) {
  const asset = await findMediaDelivery(assetId, variantKind);
  if (asset?.status !== "ready") return null;
  const userId = asset.userId;
  if (
    viewerId !== userId &&
    !(await isPublishedMediaReference(userId, asset.user.npub, routeUrl))
  ) {
    return null;
  }
  const variant =
    asset.variants.find((entry) => entry.variantKind === variantKind) ??
    asset.variants.find((entry) => entry.variantKind === "original");
  if (!variant) return null;

  if (variant.provider === "S3") {
    return ownedS3MediaUrl(variant.url, userId);
  }
  const settings = await loadUploadProviderSettings(userId);
  const target = blossomMediaUrl(
    variant.url,
    asset.sha256,
    variant.provider,
    settings
  );
  if (
    target &&
    variant.provider !== "BLOSSOM_SFS" &&
    !(await inspectExternalBlossomObject(target))
  )
    return null;

  return target;
}
