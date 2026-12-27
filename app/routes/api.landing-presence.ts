import { type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";

import { requireUserId } from "~/features/auth/auth.server";
import { dropAvatarCache } from "~/features/public-stats/avatar.server";
import {
  bustPublicStatsCache,
  publicStatsEnabled,
} from "~/features/public-stats/public-stats.server";
import {
  findLandingPresence,
  markLandingNoticeSeen,
  setLandingVisibility,
} from "~/features/public-stats/repositories/public-stats-data.server";
import { withCSRFProtection } from "~/lib/csrf.server";
import { jsonResponse } from "~/lib/http/json-response";

export async function loader({ request }: LoaderFunctionArgs) {
  const userId = await requireUserId(request);
  if (!publicStatsEnabled()) return jsonResponse({ available: false });
  const user = await findLandingPresence(userId);
  if (!user) return jsonResponse({ error: "Not found" }, { status: 404 });
  return jsonResponse({
    available: true,
    hideFromLanding: user.hideFromLanding,
    showNotice: !user.hideFromLanding && user.landingNoticeSeenAt == null,
  });
}

async function apply(userId: string, formData: FormData): Promise<Response> {
  const intent = formData.get("intent");
  const user = await findLandingPresence(userId);
  if (!user) return jsonResponse({ error: "Not found" }, { status: 404 });

  if (intent === "dismiss") {
    await markLandingNoticeSeen(userId);
    return jsonResponse({ ok: true });
  }

  if (intent === "visibility") {
    const hide = formData.get("hideFromLanding") === "true";
    await setLandingVisibility(userId, hide);
    await dropAvatarCache(user.npub);
    await bustPublicStatsCache();
    return jsonResponse({ ok: true, available: true, hideFromLanding: hide });
  }

  return jsonResponse({ error: "Unknown intent" }, { status: 400 });
}

export const action = withCSRFProtection(
  async ({ request }: ActionFunctionArgs) => {
    const userId = await requireUserId(request);
    if (!publicStatsEnabled())
      return jsonResponse({ error: "Not found" }, { status: 404 });
    return apply(userId, await request.formData());
  }
);
