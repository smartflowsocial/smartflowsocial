import { redirect, data } from "react-router";
import type { LoaderFunctionArgs, MetaFunction } from "react-router";

import { LoginPage } from "~/features/auth";
import { getUser } from "~/features/auth/auth.server";
import {
  parsePlanSelection,
  planReviewPath,
} from "~/features/payments/checkout/plan-selection";
import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import {
  referralContextCookie,
  serializeReferralContext,
} from "~/features/referral/referral-context.server";
import { validateAndNormalizeRefNpub } from "~/features/referral/referral-validation.server";
import { BRAND_DESCRIPTION } from "~/lib/brand";
import { buildSeoMeta, siteOriginFromMatches } from "~/lib/seo";

const CACHE_CONTROL = "no-cache, no-store, must-revalidate";

/**
 * App root: show login when not authenticated, redirect to dashboard when logged in.
 * Marketing landing lives at smartflow.social (static site).
 * Referral: on ?ref=npub1... (valid npub), set HTTP-only referral context cookie (7 days).
 */
export const loader = async ({ request, url }: LoaderFunctionArgs) => {
  try {
    const user = await getUser(request);
    if (user) {
      const selection =
        currentDeployment().mode === "self-hosted"
          ? null
          : parsePlanSelection(url.searchParams);
      return redirect(selection ? planReviewPath(selection) : "/dashboard", {
        headers: { "Cache-Control": CACHE_CONTROL },
      });
    }

    const refParam = url.searchParams.get("ref");
    const referrerNpub = validateAndNormalizeRefNpub(refParam);

    const headers = new Headers();
    headers.set("Cache-Control", CACHE_CONTROL);

    if (referrerNpub) {
      const referralContext = {
        referrer_npub: referrerNpub,
        created_at: new Date().toISOString(),
      };
      const cookieValue = await referralContextCookie.serialize(
        serializeReferralContext(referralContext)
      );
      headers.append("Set-Cookie", cookieValue);
    }

    return data({}, { headers });
  } catch (error) {
    if (error instanceof Response) {
      return error;
    }
    const { handleLoaderError } = await import("~/lib/error-handler.server");
    return handleLoaderError(error, {});
  }
};

export const meta: MetaFunction = ({ matches }) => {
  const siteOrigin = siteOriginFromMatches(matches);
  return buildSeoMeta(
    {
      description: BRAND_DESCRIPTION,
      robots: "index, follow",
      canonicalPath: "/",
      ogType: "website",
      includeAuthor: true,
    },
    { siteOrigin }
  );
};

export default LoginPage;
