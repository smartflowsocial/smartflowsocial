import type { ActionFunctionArgs } from "react-router";

import {
  consumeLoginChallengeAndCreateSession,
  getLoginChallengeForVerify,
} from "~/features/auth/auth.server";
import {
  loginChallengeCookie,
  loginRequestOrigin,
  verifyLoginProof,
} from "~/features/auth/login-proof.server";
import {
  getCompleteProfile,
  LOGIN_FLOW_PRIMAL_FETCH_BUDGET_MS,
} from "~/features/auth/profile.server";
import { commitAuthenticatedSession } from "~/features/auth/session.server";
import {
  getReferralContextFromCookie,
  parseReferralContext,
  referralContextCookie,
} from "~/features/referral/referral-context.server";
import { AuthenticationError, ValidationError } from "~/lib/errors";
import { featureFlags } from "~/lib/feature-flags.server";
import { jsonResponse } from "~/lib/http/json-response";

const PURPOSE_LOGIN = "login";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const PROFILE_REFRESH_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export async function action({ request }: ActionFunctionArgs) {
  try {
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, { status: 405 });
    }

    if (!featureFlags.nostrAuthV2Enabled) {
      return jsonResponse(
        {
          success: false,
          error: {
            code: "FEATURE_DISABLED",
            message:
              "Nostr auth is disabled on this server (NOSTR_AUTH_V2_ENABLED=false).",
          },
        },
        { status: 404 }
      );
    }

    const origin = loginRequestOrigin(request);
    const body: unknown = await request.json().catch(() => null);
    if (
      !body ||
      typeof body !== "object" ||
      !("challengeId" in body) ||
      typeof body.challengeId !== "string" ||
      !("signedEvent" in body)
    ) {
      throw new ValidationError("Invalid login request");
    }

    const challengeId = body.challengeId;
    const transaction: unknown = await loginChallengeCookie.parse(
      request.headers.get("Cookie")
    );
    if (
      !transaction ||
      typeof transaction !== "object" ||
      !("id" in transaction) ||
      transaction.id !== challengeId ||
      !("origin" in transaction) ||
      transaction.origin !== origin
    ) {
      throw new AuthenticationError("Invalid login transaction");
    }

    const challenge = await getLoginChallengeForVerify({ id: challengeId });
    if (
      challenge?.purpose !== PURPOSE_LOGIN ||
      challenge.consumedAt ||
      challenge.expiresAt.getTime() <= Date.now()
    ) {
      throw new AuthenticationError("Invalid or expired login challenge");
    }

    const pubkey = verifyLoginProof(body.signedEvent, challenge, origin);

    // Fetch profile outside the DB transaction (network-bound, best-effort).
    // Do not block login on Primal retries/timeouts (can exceed 45s).
    const { nostrProfile } = await getCompleteProfile({
      npub: pubkey,
      primalFetchBudgetMs: LOGIN_FLOW_PRIMAL_FETCH_BUDGET_MS,
    });
    const profileJson = JSON.stringify(nostrProfile);

    // Referral context: cookie first, then body (client may send from localStorage)
    let referralContext = await getReferralContextFromCookie(request);
    if (
      !referralContext &&
      "referral_context" in body &&
      typeof body.referral_context === "string"
    ) {
      referralContext = parseReferralContext(body.referral_context);
    }

    // Consume challenge (race-safe) + create session + referral binding in a transaction
    const sessionId = await consumeLoginChallengeAndCreateSession({
      challengeId,
      pubkey,
      profileJson,
      sessionTtlMs: SESSION_TTL_MS,
      profileRefreshTtlMs: PROFILE_REFRESH_TTL_MS,
      referralContext: referralContext ?? undefined,
    });

    const sessionCookie = await commitAuthenticatedSession(
      sessionId,
      Math.floor(SESSION_TTL_MS / 1000)
    );

    // Clear referral context cookie after binding (post-binding cleanup)
    const clearReferralCookie = await referralContextCookie.serialize("", {
      maxAge: 0,
    });

    const headers = new Headers();
    headers.append("Set-Cookie", sessionCookie);
    headers.append("Set-Cookie", clearReferralCookie);
    headers.set("Cache-Control", "no-store");

    return jsonResponse(
      {
        success: true,
        redirectTo: "/dashboard",
        pubkey,
      },
      { headers }
    );
  } catch (error) {
    const { handleActionError } = await import("~/lib/error-handler.server");
    return handleActionError(error);
  }
}
