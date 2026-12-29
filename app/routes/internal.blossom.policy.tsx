import type { LoaderFunctionArgs, MetaFunction } from "react-router";

import {
  getSubscriptionData,
  isSubscriptionActiveForGating,
} from "~/features/payments";
import { getUserByNpub } from "~/features/user";
import { env } from "~/lib/env.server";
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

function authorizeInternalRequest(request: Request): boolean {
  const provided = request.headers.get("x-internal-secret") ?? "";
  return secretsMatch(provided, BLOSSOM_INTERNAL_SECRET);
}

export async function loader({ request, url }: LoaderFunctionArgs) {
  if (!authorizeInternalRequest(request)) {
    return jsonResponse({ error: "unauthorized" }, { status: 401 });
  }

  const pubkeyParam =
    url.searchParams.get("pubkey") ?? request.headers.get("x-pubkey") ?? "";
  const pubkeyHex = pubkeyParam.trim().toLowerCase();

  if (!pubkeyHex || pubkeyHex.length < 32) {
    return jsonResponse({
      active: false,
      planId: null,
      allowCompatUpload: false,
      reason: "invalid_pubkey",
    });
  }

  let user = await getUserByNpub(pubkeyHex);
  if (!user) {
    const npub = nostrAdapter.encodeNpub(pubkeyHex);
    if (npub) user = await getUserByNpub(npub);
  }
  if (!user?.isEnabled) {
    return jsonResponse({
      active: false,
      planId: null,
      allowCompatUpload: false,
      reason: "user_missing_or_disabled",
    });
  }

  const [active, subscriptionData] = await Promise.all([
    isSubscriptionActiveForGating(user.id),
    getSubscriptionData(user.id),
  ]);

  const planId =
    subscriptionData.currentSubscription?.planId.toLowerCase() ?? "free";
  const isFreePlan = planId === "free";
  const allowCompatUpload = active && !isFreePlan;

  return jsonResponse({
    active,
    planId,
    allowCompatUpload,
    reason: allowCompatUpload
      ? "allowed"
      : isFreePlan
        ? "free_plan"
        : "inactive",
  });
}
