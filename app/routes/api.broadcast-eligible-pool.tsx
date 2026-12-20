import { type LoaderFunctionArgs } from "react-router";

import { requireUserId } from "~/features/auth/auth.server";
import { getBroadcastEligiblePoolPubkeys } from "~/features/broadcast/broadcast-recipient-picker.server";
import { jsonResponse } from "~/lib/http/json-response";

/**
 * GET ?pool=followers|mutuals  -  eligible pubkey list for recipient picker (cache-based).
 */
export async function loader({ request, url }: LoaderFunctionArgs) {
  const userId = await requireUserId(request);
  const pool = url.searchParams.get("pool");
  if (pool !== "followers" && pool !== "mutuals") {
    return jsonResponse({ error: "Invalid pool" }, { status: 400 });
  }

  const { pubkeys, fetchFailed, complete } =
    await getBroadcastEligiblePoolPubkeys(userId, pool);

  return jsonResponse({
    pubkeys,
    fetchFailed,
    coverage: "locally_indexed",
    consistency: "rolling",
    complete,
    truncatedNote: complete
      ? null
      : "This is a partial view of NostrMash’s locally indexed audience.",
  });
}
