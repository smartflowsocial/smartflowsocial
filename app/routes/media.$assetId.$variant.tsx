import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { redirect } from "react-router";

import { getUserId } from "~/features/auth/session.server";
import { resolveMediaDelivery } from "~/features/upload";
import { jsonResponse } from "~/lib/http/json-response";
import { buildSeoMeta, siteOriginFromMatches } from "~/lib/seo";

export const meta: MetaFunction = ({ matches }) =>
  buildSeoMeta(
    { page: "Media", robots: "noindex, nofollow" },
    { siteOrigin: siteOriginFromMatches(matches) }
  );

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function loader({ request, params }: LoaderFunctionArgs) {
  const assetId = params["assetId"];
  const variant = params["variant"] ?? "original";
  const userId = await getUserId(request);
  const canonical = new URL(request.url);
  const target = assetId
    ? await resolveMediaDelivery(
        assetId,
        userId,
        variant,
        canonical.origin + canonical.pathname
      )
    : null;
  if (!target) {
    return jsonResponse(
      { error: "media_not_found" },
      {
        status: 404,
        headers: responseHeaders,
      }
    );
  }
  return redirect(target.href, { headers: responseHeaders });
}
