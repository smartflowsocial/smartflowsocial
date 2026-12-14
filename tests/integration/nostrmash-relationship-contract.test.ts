import { describe, expect, it, vi } from "vitest";

const localURL = vi.hoisted(
  () => process.env["SFS_NOSTRMASH_RELATIONSHIP_TEST_URL"]
);
vi.mock(import("~/lib/env.server"), async (importOriginal) => {
  const { env } = await importOriginal();
  return {
    env: {
      ...env,
      NOSTRMASH_BASE_URL: localURL,
      NOSTRMASH_RELATIONSHIP_WITNESS_TOKEN:
        process.env["SFS_NOSTRMASH_RELATIONSHIP_TEST_WITNESS_TOKEN"],
    },
  };
});

import { resolveAudiencePubkeys } from "~/features/broadcast/broadcast-resolve.server";
import {
  checkAudienceMembership,
  readLocalAudienceRoster,
  readFollowWitnessStep,
  revalidateFollowWitnesses,
} from "~/features/nostr/relationship-evidence.server";

const organizer = "1".repeat(64);
const incoming = "a".repeat(64);
const reciprocal = "b".repeat(64);
const empty = "c".repeat(64);
const projectionPending = "d".repeat(64);
const missing = "e".repeat(64);
const conflictingWinner = "4".repeat(64);

describe.runIf(!!localURL && new URL(localURL).hostname === "127.0.0.1")(
  "SmartFlowSocial native relationship wire contract",
  () => {
    it("uses the current local graph for attendee and broadcast evidence", async () => {
      const checked = await checkAudienceMembership(
        organizer,
        [
          incoming,
          reciprocal,
          empty,
          missing,
          projectionPending,
          conflictingWinner,
        ],
        "incoming"
      );
      expect(checked).toEqual({
        present: [incoming, reciprocal],
        absent: [empty],
        unknown: [missing, projectionPending, conflictingWinner],
      });
      const selection = await resolveAudiencePubkeys({
        senderPubkeyHex: organizer,
        audienceType: "CUSTOM",
        customLines: [incoming, empty, missing, "invalid"],
      });
      expect(selection).toEqual({
        pubkeys: [incoming],
        invalidCustom: 1,
        excludedNonFollowers: 1,
        unknownCount: 1,
        evaluatedCount: 3,
        graphFetchFailed: true,
      });
    });

    it.runIf(
      Boolean(process.env["SFS_NOSTRMASH_RELATIONSHIP_TEST_WITNESS_TOKEN"])
    )(
      "round trips signed present and absent evidence over the dedicated witness API",
      async () => {
        const deadline = performance.now() + 8000;
        const { witnesses } = await readFollowWitnessStep(
          [incoming, empty, missing].map((candidate) => ({
            follower_pubkey: candidate,
            followed_pubkey: organizer,
          })),
          deadline
        );
        expect(witnesses.map(({ status }) => status)).toEqual([
          "present",
          "absent",
        ]);
        const validated = await revalidateFollowWitnesses(witnesses, deadline);
        expect(Number.isFinite(Date.parse(validated.asOf))).toBe(true);
        expect(validated.invalidIndices).toEqual([]);
      }
    );

    it("enumerates only reciprocal members in the bounded local mutual snapshot", async () => {
      await expect(
        readLocalAudienceRoster(organizer, "mutuals", "snapshot")
      ).resolves.toEqual({
        pubkeys: [reciprocal],
        complete: true,
        consistency: "snapshot",
        coverage: "locally_indexed",
        evidence: "verified_relationships",
      });
      await expect(
        resolveAudiencePubkeys({
          senderPubkeyHex: organizer,
          audienceType: "MUTUALS",
          customLines: [],
        })
      ).resolves.toMatchObject({
        pubkeys: [reciprocal],
        graphFetchFailed: false,
        unknownCount: 0,
      });
    });
  }
);
