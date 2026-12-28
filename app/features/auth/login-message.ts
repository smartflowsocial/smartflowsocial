import { brandLoginChallengeTitle } from "~/lib/brand";

export const LOGIN_EVENT_KIND = 27235;

export function canonicalLoginMessage(input: {
  origin: string;
  nonce: string;
  expiresAtIso: string;
}): string {
  return [
    brandLoginChallengeTitle,
    "",
    `Origin: ${input.origin}`,
    `Nonce: ${input.nonce}`,
    "Purpose: login",
    `Expires: ${input.expiresAtIso}`,
  ].join("\n");
}
