import { type LoaderFunctionArgs } from "react-router";

import { requireUserId } from "~/features/auth/auth.server";
import { readLocalAudienceRoster } from "~/features/nostr/relationship-evidence.server";
import { getUserById } from "~/features/user";
import { jsonResponse } from "~/lib/http/json-response";
import { nostrAdapter } from "~/lib/nostr-adapter.server";

/**
 * GET ?type=MUTUALS  -  estimated graph audience size (cache-based).
 */
export async function loader({ request, url }: LoaderFunctionArgs) {
  const userId = await requireUserId(request);
  const type = url.searchParams.get("type");
  if (type !== "MUTUALS") {
    return jsonResponse({ error: "Invalid type" }, { status: 400 });
  }

  const user = await getUserById(userId);
  if (!user?.npub) {
    return jsonResponse({ count: null, fetchFailed: true });
  }
  const hex =
    nostrAdapter.decodeNpub(user.npub)?.toLowerCase() ??
    user.npub.toLowerCase();
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    return jsonResponse({ count: null, fetchFailed: true });
  }

  const r = await readLocalAudienceRoster(hex, "mutuals", "preview");

  return jsonResponse({
    count: r.complete ? r.pubkeys.length : null,
    fetchFailed: !r.complete,
    complete: r.complete,
    coverage: r.coverage,
    consistency: r.consistency,
  });
}
