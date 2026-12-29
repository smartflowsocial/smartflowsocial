/**
 * Internal subscription-status endpoint for the SmartFlowSocial Blossom gateway.
 * Blossom calls GET /internal/subscription-status?pubkey=<hex> with header
 * x-internal-secret to decide if a pubkey is allowed to upload (403 when inactive).
 * No session/cookies; server-to-server only.
 *
 * Access to our own Blossom server is gated by subscription: active is true only
 * when the user has an active subscription within the current billing period
 * (or lifetime access).
 */

import type { LoaderFunctionArgs, MetaFunction } from "react-router";

import { isSubscriptionActiveForGating } from "~/features/payments";
import { getUserByNpub } from "~/features/user";
import { env } from "~/lib/env.server";
import { logInfo } from "~/lib/error-logger.server";
import { jsonResponse } from "~/lib/http/json-response";
import { nostrAdapter } from "~/lib/nostr-adapter.server";
import { secretsMatch } from "~/lib/secret-match.server";
import { buildSeoMeta, siteOriginFromMatches } from "~/lib/seo";

const BLOSSOM_INTERNAL_SECRET = env.BLOSSOM_INTERNAL_SECRET?.trim() ?? "";

export const meta: MetaFunction = ({ matches }) =>
  buildSeoMeta(
    { page: "Internal", robots: "noindex, nofollow" },
    { siteOrigin: siteOriginFromMatches(matches) }
  );

export async function loader({ request, url }: LoaderFunctionArgs) {
  const secret = request.headers.get("x-internal-secret") ?? "";
  if (!secretsMatch(secret, BLOSSOM_INTERNAL_SECRET)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const pubkeyParam =
    url.searchParams.get("pubkey") ?? request.headers.get("x-pubkey") ?? "";
  const pubkeyHex = pubkeyParam.trim().toLowerCase();
  if (!pubkeyHex || pubkeyHex.length < 32) {
    logInfo("Blossom subscription-status: invalid or missing pubkey", {
      pubkeyLength: pubkeyHex.length,
    });
    return jsonResponse({ active: false });
  }

  // User.npub is stored as hex (from login flow), so look up by hex first; fallback to bech32 npub
  let user = await getUserByNpub(pubkeyHex);
  if (!user) {
    const npub = nostrAdapter.encodeNpub(pubkeyHex);
    if (npub) user = await getUserByNpub(npub);
  }
  if (!user) {
    logInfo("Blossom subscription-status: no user found for pubkey", {
      pubkeyLength: pubkeyHex.length,
    });
    return jsonResponse({ active: false });
  }
  if (!user.isEnabled) {
    logInfo("Blossom subscription-status: user disabled", {
      userId: user.id,
      pubkeyLength: pubkeyHex.length,
    });
    return jsonResponse({ active: false });
  }

  const active = await isSubscriptionActiveForGating(user.id);
  if (!active) {
    logInfo("Blossom subscription-status: subscription not active for gating", {
      userId: user.id,
      pubkeyLength: pubkeyHex.length,
    });
  }
  return jsonResponse({ active });
}
