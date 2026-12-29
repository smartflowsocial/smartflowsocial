/**
 * Proxy for notification assets (e.g. profile pictures) so push payloads
 * can use same-origin URLs. iOS often does not display images from
 * cross-origin URLs in push notifications.
 *
 * GET /api/notification-asset?url=<encoded-https-url>
 * - Validates url (HTTPS only; host allowlist).
 * - Fetches the image and streams it back with appropriate headers.
 */

import type { LoaderFunctionArgs } from "react-router";

import { ValidationError } from "~/lib/errors";
import {
  fetchPublicResource,
  isAllowedPublicResourceUrl,
  readBoundedResource,
} from "~/lib/outbound-url.server";

const ALLOWED_HOSTS = [
  "m.primal.net",
  "primal.net",
  "cdn.nostr.build",
  "nostr.build",
  "i.nostr.build",
  "img.nostr.build",
  "image.nostr.build",
  "media.nostr.band",
  "nostr.band",
  "void.cat",
  "cdn.void.cat",
];

const FETCH_TIMEOUT_MS = 8000;
const MAX_ASSET_BYTES = 8 * 1024 * 1024;
const CACHE_MAX_AGE = 24 * 60 * 60; // 24 hours

function isAllowedUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return ALLOWED_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );
}

export async function loader({ url }: LoaderFunctionArgs) {
  const targetParam = url.searchParams.get("url");
  const targetUrl = targetParam && URL.parse(targetParam);
  if (
    !targetUrl ||
    !isAllowedPublicResourceUrl(targetUrl) ||
    !isAllowedUrl(targetUrl)
  ) {
    throw new ValidationError("Invalid notification asset URL");
  }

  const upstream = await fetchPublicResource(targetUrl, {
    timeoutMs: FETCH_TIMEOUT_MS,
    headers: { "User-Agent": "Smartflow-Notification-Asset/1.0" },
    allowsUrl: isAllowedUrl,
  }).catch(() => null);
  if (!upstream) throw new ValidationError("Failed to fetch asset");

  if (!upstream.ok) {
    await upstream.body?.cancel();
    throw new ValidationError("Upstream returned error", {
      status: upstream.status,
    });
  }

  const contentType =
    upstream.headers.get("content-type")?.split(";")[0]?.trim() ?? "image/jpeg";
  const isImage =
    contentType.startsWith("image/") ||
    contentType === "application/octet-stream";

  if (!isImage) {
    await upstream.body?.cancel();
    throw new ValidationError("Upstream response is not an image");
  }

  const body = await readBoundedResource(upstream, MAX_ASSET_BYTES).catch(
    () => null
  );
  if (!body?.length)
    throw new ValidationError("Unable to read notification asset");

  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": `public, max-age=${CACHE_MAX_AGE}, stale-while-revalidate=86400`,
    },
  });
}
