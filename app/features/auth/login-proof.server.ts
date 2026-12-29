import { validateEvent, verifyEvent } from "nostr-tools";
import { createCookie } from "react-router";

import { env } from "~/lib/env.server";
import { AuthenticationError } from "~/lib/errors";

import { canonicalLoginMessage, LOGIN_EVENT_KIND } from "./login-message";

export const LOGIN_CHALLENGE_TTL_SECONDS = 5 * 60;
const CLOCK_SKEW_SECONDS = 60;
const INVALID_PROOF = "Invalid login proof";

export const loginChallengeCookie = createCookie("__nostr_login", {
  httpOnly: true,
  maxAge: LOGIN_CHALLENGE_TTL_SECONDS,
  path: "/auth/nostr",
  sameSite: "strict",
  secrets: [env.SESSION_SECRET],
  secure: env.NODE_ENV === "production",
});

export function loginRequestOrigin(request: Request): string {
  const origin = new URL(request.url).origin;
  if (request.headers.get("Origin") !== origin) {
    throw new AuthenticationError("Login requires a same-origin request");
  }
  return origin;
}

export function verifyLoginProof(
  proof: unknown,
  challenge: {
    nonce: string;
    createdAt: Date;
    expiresAt: Date;
    pubkey: string | null;
  },
  origin: string
): string {
  if (
    !validateEvent(proof) ||
    !("id" in proof) ||
    typeof proof.id !== "string" ||
    !/^[0-9a-f]{64}$/.test(proof.id) ||
    !("sig" in proof) ||
    typeof proof.sig !== "string" ||
    !/^[0-9a-f]{128}$/.test(proof.sig) ||
    proof.kind !== LOGIN_EVENT_KIND ||
    !Number.isSafeInteger(proof.created_at) ||
    proof.created_at <
      Math.floor(challenge.createdAt.getTime() / 1000) - CLOCK_SKEW_SECONDS ||
    proof.created_at > Math.floor(Date.now() / 1000) + CLOCK_SKEW_SECONDS ||
    proof.pubkey !== challenge.pubkey ||
    proof.content !==
      canonicalLoginMessage({
        origin,
        nonce: challenge.nonce,
        expiresAtIso: challenge.expiresAt.toISOString(),
      })
  ) {
    throw new AuthenticationError(INVALID_PROOF);
  }

  let verified: boolean;
  try {
    verified = verifyEvent({
      id: proof.id,
      sig: proof.sig,
      pubkey: proof.pubkey,
      kind: proof.kind,
      created_at: proof.created_at,
      tags: proof.tags,
      content: proof.content,
    });
  } catch {
    throw new AuthenticationError(INVALID_PROOF);
  }
  if (!verified) throw new AuthenticationError(INVALID_PROOF);
  return proof.pubkey;
}
