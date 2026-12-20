import type { BroadcastAudienceType } from "@prisma/client";

import {
  checkAudienceMembership,
  readLocalAudienceRoster,
  RelationshipEvidencePending,
  type RelationshipIssue,
} from "~/features/nostr/relationship-evidence.server";
import { nostrAdapter } from "~/lib/nostr-adapter.server";

const HEX64 = /^[0-9a-f]{64}$/i;

interface CustomMembership {
  present: string[];
  absent: string[];
  unknown: string[];
  issue?: RelationshipIssue;
  decision?: { asOf: string; startedAt: number };
}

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
  checkCustom?: (owner: string, keys: string[]) => Promise<CustomMembership>;
  checkMutual?: (owner: string) => Promise<{
    pubkeys: string[];
    evaluatedCount: number;
    decision: NonNullable<CustomMembership["decision"]>;
  }>;
}): Promise<{
  pubkeys: string[];
  invalidCustom: number;
  excludedNonFollowers?: number;
  unknownCount: number;
  evaluatedCount: number;
  graphFetchFailed: boolean;
  issue?: RelationshipIssue;
  decision?: CustomMembership["decision"];
}> {
  const owner = input.senderPubkeyHex.toLowerCase();
  if (input.audienceType === "CUSTOM") {
    const { valid, invalid } = parseCustomNpubLines(input.customLines);
    const membership: CustomMembership = input.checkCustom
      ? await input.checkCustom(owner, valid)
      : await checkAudienceMembership(owner, valid, "incoming");
    return {
      pubkeys: membership.present,
      invalidCustom: invalid,
      excludedNonFollowers: membership.absent.length,
      unknownCount: membership.unknown.length,
      evaluatedCount: valid.filter((key) => key !== owner).length,
      graphFetchFailed: membership.unknown.length > 0 || !!membership.issue,
      ...(membership.issue ? { issue: membership.issue } : {}),
      ...(membership.decision ? { decision: membership.decision } : {}),
    };
  }
  if (input.audienceType === "MUTUALS" && input.checkMutual) {
    try {
      return {
        ...(await input.checkMutual(owner)),
        invalidCustom: 0,
        unknownCount: 0,
        graphFetchFailed: false,
      };
    } catch (error) {
      // Older compatible deployments can still serve the original bounded
      // verified snapshot. An incomplete result remains ineligible to send.
      if (
        !(error instanceof RelationshipEvidencePending) ||
        error.issue?.reason !== "unsupported_backend"
      )
        throw error;
    }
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
      ...(roster.issue ? { issue: roster.issue } : {}),
    };
  }
  // Verified mutual snapshots validate both directions against one local state.
  // Refreshes and sends both fetch a new snapshot; preview results are not reused.
  if (roster.evidence === "verified_relationships") {
    return {
      pubkeys: roster.pubkeys,
      invalidCustom: 0,
      unknownCount: 0,
      evaluatedCount: roster.pubkeys.length,
      graphFetchFailed: false,
    };
  }
  const membership = await checkAudienceMembership(
    owner,
    roster.pubkeys,
    direction === "following"
      ? "outgoing"
      : direction === "followers"
        ? "incoming"
        : "mutual",
    ...(roster.sourceEventId ? [roster.sourceEventId] : [])
  );
  return {
    pubkeys: membership.present,
    invalidCustom: 0,
    unknownCount: membership.unknown.length,
    evaluatedCount: roster.pubkeys.length,
    graphFetchFailed:
      membership.present.length !== roster.pubkeys.length || !!membership.issue,
    ...(membership.issue ? { issue: membership.issue } : {}),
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
