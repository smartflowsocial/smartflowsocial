import { randomBytes } from "crypto";

import type { ActionFunctionArgs } from "react-router";

import { issueLoginChallenge } from "~/features/auth/auth.server";
import {
  LOGIN_CHALLENGE_TTL_SECONDS,
  loginChallengeCookie,
  loginRequestOrigin,
} from "~/features/auth/login-proof.server";
import { ValidationError } from "~/lib/errors";
import { featureFlags } from "~/lib/feature-flags.server";
import { jsonResponse } from "~/lib/http/json-response";

const PURPOSE_LOGIN = "login";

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
    const pubkey =
      body &&
      typeof body === "object" &&
      "pubkey" in body &&
      typeof body.pubkey === "string"
        ? body.pubkey.toLowerCase()
        : "";
    if (!/^[0-9a-f]{64}$/.test(pubkey)) {
      throw new ValidationError("Invalid login identity");
    }
    const nonce = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + LOGIN_CHALLENGE_TTL_SECONDS * 1000);

    const challenge = await issueLoginChallenge({
      nonce,
      purpose: PURPOSE_LOGIN,
      pubkey,
      expiresAt,
    });
    const cookie = await loginChallengeCookie.serialize({
      id: challenge.id,
      origin,
    });

    return jsonResponse(
      {
        challengeId: challenge.id,
        nonce: challenge.nonce,
        purpose: challenge.purpose,
        expiresAt: challenge.expiresAt.toISOString(),
      },
      { headers: { "Set-Cookie": cookie, "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const { handleActionError } = await import("~/lib/error-handler.server");
    return handleActionError(error);
  }
}
