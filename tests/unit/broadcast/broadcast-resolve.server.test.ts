import { BroadcastAudienceType } from "@prisma/client";
import { nip19 } from "nostr-tools";
import { beforeEach, describe, expect, it, vi } from "vitest";

const graph = vi.hoisted(() => ({
  checkAudienceMembership: vi.fn(),
  readLocalAudienceRoster: vi.fn(),
}));

vi.mock("~/features/nostr/relationship-evidence.server", () => graph);

import { normalizePubkeyInput as normalizeAudiencePubkey } from "~/features/broadcast/broadcast-audience.server";
import {
  applySuppressionAndSelf,
  normalizePubkeyInput,
  parseCustomNpubLines,
  resolveAudiencePubkeys,
} from "~/features/broadcast/broadcast-resolve.server";

const HEX_A = "a".repeat(64);
const HEX_B = "b".repeat(64);
const HEX_C = "c".repeat(64);
const SENDER = "d".repeat(64);

describe("normalizePubkeyInput", () => {
  it("returns null for blank input", () => {
    expect(normalizePubkeyInput("")).toBeNull();
    expect(normalizePubkeyInput("   ")).toBeNull();
    expect(normalizeAudiencePubkey).toBe(normalizePubkeyInput);
  });

  it("lowercases a 64-character hex pubkey", () => {
    expect(normalizePubkeyInput(`  ${HEX_A.toUpperCase()}  `)).toBe(HEX_A);
  });

  it("decodes an npub to lowercase hex", () => {
    const npub = nip19.npubEncode(HEX_B);
    expect(normalizePubkeyInput(npub)).toBe(HEX_B);
  });

  it("returns null for invalid npub and non-hex text", () => {
    expect(normalizePubkeyInput("npub1invalid")).toBeNull();
    expect(normalizePubkeyInput("not-a-pubkey")).toBeNull();
  });
});

describe("parseCustomNpubLines", () => {
  it("returns an empty result for no lines", () => {
    expect(parseCustomNpubLines([])).toEqual({ valid: [], invalid: 0 });
  });

  it("counts invalid lines and skips blanks and duplicates", () => {
    expect(
      parseCustomNpubLines([
        "",
        "   ",
        "not-a-pubkey",
        HEX_A.toUpperCase(),
        ` ${HEX_A} `,
        HEX_B,
      ])
    ).toEqual({ valid: [HEX_A, HEX_B], invalid: 1 });
  });
});

describe("resolveAudiencePubkeys", () => {
  beforeEach(() => {
    graph.checkAudienceMembership.mockReset();
    graph.readLocalAudienceRoster.mockReset();
  });

  it("separates invalid lines, locally absent relationships and unresolved recipients", async () => {
    graph.checkAudienceMembership.mockResolvedValue({
      present: [HEX_A],
      absent: [HEX_B],
      unknown: [HEX_C],
    });
    const result = await resolveAudiencePubkeys({
      audienceType: BroadcastAudienceType.CUSTOM,
      customLines: [HEX_A, HEX_B, HEX_C, "invalid", HEX_A.toUpperCase()],
      senderPubkeyHex: SENDER,
    });
    expect(result).toEqual({
      pubkeys: [HEX_A],
      invalidCustom: 1,
      excludedNonFollowers: 1,
      unknownCount: 1,
      evaluatedCount: 3,
      graphFetchFailed: true,
    });
    expect(graph.checkAudienceMembership).toHaveBeenCalledWith(
      SENDER,
      [HEX_A, HEX_B, HEX_C],
      "incoming"
    );
    expect(graph.readLocalAudienceRoster).not.toHaveBeenCalled();
  });

  it.each([
    [BroadcastAudienceType.FOLLOWERS, "followers", "incoming"],
    [BroadcastAudienceType.FOLLOWING, "following", "outgoing"],
    [BroadcastAudienceType.MUTUALS, "mutuals", "mutual"],
  ] as const)(
    "rechecks a complete %s roster with its directed policy",
    async (audienceType, roster, membership) => {
      graph.readLocalAudienceRoster.mockResolvedValue({
        complete: true,
        pubkeys: [HEX_A],
      });
      graph.checkAudienceMembership.mockResolvedValue({
        present: [HEX_A],
        absent: [],
        unknown: [],
      });
      const result = await resolveAudiencePubkeys({
        audienceType,
        customLines: [],
        senderPubkeyHex: SENDER,
      });
      expect(result).toMatchObject({
        pubkeys: [HEX_A],
        graphFetchFailed: false,
      });
      expect(graph.readLocalAudienceRoster).toHaveBeenCalledWith(
        SENDER,
        roster,
        "snapshot"
      );
      expect(graph.checkAudienceMembership).toHaveBeenCalledWith(
        SENDER,
        [HEX_A],
        membership
      );
    }
  );

  it("stops a mutual selection when the roster is partial or changed before rechecking", async () => {
    const input = {
      audienceType: BroadcastAudienceType.MUTUALS,
      customLines: [],
      senderPubkeyHex: SENDER,
    };
    graph.readLocalAudienceRoster.mockResolvedValueOnce({
      complete: false,
      pubkeys: [HEX_A],
    });
    await expect(resolveAudiencePubkeys(input)).resolves.toMatchObject({
      graphFetchFailed: true,
    });
    expect(graph.checkAudienceMembership).not.toHaveBeenCalled();

    graph.readLocalAudienceRoster.mockResolvedValueOnce({
      complete: true,
      pubkeys: [HEX_A],
    });
    graph.checkAudienceMembership.mockResolvedValue({
      present: [],
      absent: [HEX_A],
      unknown: [],
    });
    await expect(resolveAudiencePubkeys(input)).resolves.toMatchObject({
      graphFetchFailed: true,
    });
  });
});

describe("applySuppressionAndSelf", () => {
  it("drops self and suppressed pubkeys and keeps the rest", () => {
    const result = applySuppressionAndSelf({
      pubkeys: [SENDER.toUpperCase(), HEX_A.toUpperCase(), HEX_B, HEX_B],
      selfPubkeyHex: SENDER,
      suppressed: new Set([HEX_A]),
    });

    expect(result).toEqual({
      included: [HEX_B, HEX_B],
      suppressedCount: 1,
      selfSkipped: true,
    });
  });

  it("keeps every pubkey when none are self or suppressed", () => {
    expect(
      applySuppressionAndSelf({
        pubkeys: [],
        selfPubkeyHex: SENDER,
        suppressed: new Set(),
      })
    ).toEqual({ included: [], suppressedCount: 0, selfSkipped: false });

    expect(
      applySuppressionAndSelf({
        pubkeys: [HEX_C],
        selfPubkeyHex: SENDER,
        suppressed: new Set([HEX_A]),
      })
    ).toEqual({ included: [HEX_C], suppressedCount: 0, selfSkipped: false });
  });
});
