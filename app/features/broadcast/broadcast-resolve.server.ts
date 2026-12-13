import type { BroadcastAudienceType } from "@prisma/client";

import {
  checkAudienceMembership,
  readLocalAudienceRoster,
} from "~/features/nostr/relationship-evidence.server";
import { nostrAdapter } from "~/lib/nostr-adapter.server";

const HEX64 = /^[0-9a-f]{64}$/i;

export function normalizePubkeyInput(line: string): string | null {
  const s = line.trim();
  if (!s) return null;
  if (HEX64.test(s)) return s.toLowerCase();
  const decoded = nostrAdapter.decodeNpub(s);
  if (decoded && HEX64.test(decoded)) return decoded.toLowerCase();
  return null;
}

export function parseCustomNpubLines(lines: string[]): {
  valid: string[];
  invalid: number;
} {
  const seen = new Set<string>();
  const valid: string[] = [];
  let invalid = 0;
  for (const line of lines) {
    const p = normalizePubkeyInput(line);
    if (!p) {
      if (line.trim()) invalid += 1;
      continue;
    }
    if (seen.has(p)) continue;
    seen.add(p);
    valid.push(p);
  }
  return { valid, invalid };
}

export async function resolveAudiencePubkeys(input: {
  audienceType: BroadcastAudienceType;
  customLines: string[];
  senderPubkeyHex: string;
}): Promise<{
  pubkeys: string[];
  invalidCustom: number;
  excludedNonFollowers?: number;
  unknownCount: number;
  evaluatedCount: number;
  graphFetchFailed: boolean;
}> {
  const owner = input.senderPubkeyHex.toLowerCase();
  if (input.audienceType === "CUSTOM") {
    const { valid, invalid } = parseCustomNpubLines(input.customLines);
    const membership = await checkAudienceMembership(owner, valid, "incoming");
    return {
      pubkeys: membership.present,
      invalidCustom: invalid,
      excludedNonFollowers: membership.absent.length,
      unknownCount: membership.unknown.length,
      evaluatedCount: valid.filter((key) => key !== owner).length,
      graphFetchFailed: membership.unknown.length > 0,
    };
  }
  const direction =
    input.audienceType === "FOLLOWING"
      ? "following"
      : input.audienceType === "FOLLOWERS"
        ? "followers"
        : "mutuals";
  const roster = await readLocalAudienceRoster(owner, direction, "snapshot");
  if (!roster.complete) {
    return {
      pubkeys: roster.pubkeys,
      invalidCustom: 0,
      unknownCount: 0,
      evaluatedCount: 0,
      graphFetchFailed: true,
    };
  }
  const membership = await checkAudienceMembership(
    owner,
    roster.pubkeys,
    direction === "following"
      ? "outgoing"
      : direction === "followers"
        ? "incoming"
        : "mutual"
  );
  return {
    pubkeys: membership.present,
    invalidCustom: 0,
    unknownCount: membership.unknown.length,
    evaluatedCount: roster.pubkeys.length,
    graphFetchFailed: membership.present.length !== roster.pubkeys.length,
  };
}

export function applySuppressionAndSelf(input: {
  pubkeys: string[];
  selfPubkeyHex: string;
  suppressed: Set<string>;
}): {
  included: string[];
  suppressedCount: number;
  selfSkipped: boolean;
} {
  const selfLower = input.selfPubkeyHex.toLowerCase();
  let suppressedCount = 0;
  let selfSkipped = false;
  const included: string[] = [];
  for (const p of input.pubkeys) {
    const pl = p.toLowerCase();
    if (pl === selfLower) {
      selfSkipped = true;
      continue;
    }
    if (input.suppressed.has(pl)) {
      suppressedCount += 1;
      continue;
    }
    included.push(pl);
  }
  return { included, suppressedCount, selfSkipped };
}
