import { redirect } from "react-router";
import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  MetaFunction,
} from "react-router";

import { logout } from "~/features/auth/auth.server";
import { withCSRFProtection } from "~/lib/csrf.server";
import { buildSeoMeta, siteOriginFromMatches } from "~/lib/seo";

export const meta: MetaFunction = ({ matches }) =>
  buildSeoMeta(
    { page: "Logout", robots: "noindex, nofollow" },
    { siteOrigin: siteOriginFromMatches(matches) }
  );

export const action = withCSRFProtection(
  async ({ request }: ActionFunctionArgs) => {
    const wantsAcknowledgement =
      request.headers.get("Accept") === "application/json";
    try {
      const response = await logout(request);
      if (!wantsAcknowledgement) return response;
      const cookie = response.headers.get("Set-Cookie");
      if (!cookie) return new Response(null, { status: 500 });
      return new Response(null, {
        status: 204,
        headers: { "Set-Cookie": cookie, "Cache-Control": "no-store" },
      });
    } catch (error) {
      const { logWarning } = await import("~/lib/error-logger.server");
      logWarning("Logout failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      return wantsAcknowledgement
        ? new Response(null, { status: 500 })
        : redirect("/");
    }
  }
);

export const loader = async ({ request: _request }: LoaderFunctionArgs) => {
  try {
    return redirect("/");
  } catch (_error) {
    // For logout loader, errors are non-critical - just redirect
    return redirect("/");
  }
};
