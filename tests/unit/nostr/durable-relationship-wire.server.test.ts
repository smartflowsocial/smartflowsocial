import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ token: "scoped-witness-test" }));

vi.mock(import("~/lib/env.server"), async (original) => {
  const { env } = await original();
  return {
    env: {
      ...env,
      NOSTRMASH_BASE_URL: "https://witness.example",
      NOSTRMASH_API_TOKEN: "ordinary-api-test",
      get NOSTRMASH_RELATIONSHIP_WITNESS_TOKEN() {
        return config.token;
      },
    },
  };
});

import {
  type FollowWitness,
  durableFollowVerificationEnabled,
  MAX_DURABLE_FOLLOW_PAIRS,
  MAX_DURABLE_FOLLOW_STEP,
  readFollowWitnessStep,
  revalidateFollowWitnesses,
} from "~/features/nostr/relationship-evidence.server";

const founder = "a".repeat(64);
const observer = "b".repeat(64);
const snapshot = "2026-12-13T00:00:00.123456Z";
const positive: FollowWitness = {
  follower_pubkey: founder,
  followed_pubkey: observer,
  source_event_id: "c".repeat(64),
  status: "present",
};
const budget = () => performance.now() + 8000;

describe("durable relationship witness wire contract", () => {
  const fetcher = vi.fn<typeof fetch>();
  beforeEach(() => {
    config.token = "scoped-witness-test";
    fetcher.mockReset();
    vi.stubGlobal("fetch", fetcher);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("uses only the dedicated token and refuses redirects for revalidation", async () => {
    fetcher.mockResolvedValue(
      Response.json({
        checked: 1,
        as_of: snapshot,
        mismatches: [{ index: 0, reason: "source_changed" }],
      })
    );
    expect(durableFollowVerificationEnabled()).toBe(true);
    const result = await revalidateFollowWitnesses([positive], budget());
    expect(result.asOf).toBe(snapshot);
    expect(result.invalidIndices).toEqual([0]);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith(
      "https://witness.example/api/v1/relationships/witnesses/revalidate",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        body: JSON.stringify({ witnesses: [positive] }),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: "Bearer scoped-witness-test",
        },
      })
    );
  });

  it("does not contact the backend when disabled, out of time, or over the limit", async () => {
    config.token = " ";
    expect(durableFollowVerificationEnabled()).toBe(false);
    await expect(
      revalidateFollowWitnesses([positive], budget())
    ).rejects.toMatchObject({ issue: { reason: "unsupported_backend" } });
    config.token = "scoped-witness-test";
    await expect(revalidateFollowWitnesses([], budget())).rejects.toThrow(
      "Expected a bounded nonempty set"
    );
    await expect(
      revalidateFollowWitnesses(
        Array.from({ length: MAX_DURABLE_FOLLOW_PAIRS + 1 }, () => positive),
        budget()
      )
    ).rejects.toThrow("Expected a bounded nonempty set");
    await expect(
      revalidateFollowWitnesses([positive], performance.now() - 10)
    ).rejects.toMatchObject({ issue: { reason: "verification_incomplete" } });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    [404, "unsupported_backend"],
    [401, "backend_configuration"],
    [429, "backend_unavailable"],
  ])(
    "keeps status %d distinct from relationship absence",
    async (status, reason) => {
      fetcher.mockResolvedValue(
        new Response("not a successful reply", { status })
      );
      await expect(
        revalidateFollowWitnesses([positive], budget())
      ).rejects.toMatchObject({ issue: { reason } });
    }
  );

  it.each([
    { checked: 2, as_of: snapshot, mismatches: [] },
    { checked: 1, as_of: snapshot, mismatches: [{ index: 1 }] },
    { checked: 1, as_of: snapshot, mismatches: [{ index: 0 }, { index: 0 }] },
    { checked: 1, as_of: "yesterday", mismatches: [] },
  ])(
    "rejects incomplete or ambiguous verification snapshots",
    async (reply) => {
      fetcher.mockResolvedValue(Response.json(reply));
      await expect(
        revalidateFollowWitnesses([positive], budget())
      ).rejects.toMatchObject({ issue: { reason: "verification_incomplete" } });
    }
  );

  it("preserves definitive evidence from a bounded partial step only", async () => {
    const pairs = Array.from({ length: 51 }, (_, n) => ({
      follower_pubkey: (n + 1).toString(16).padStart(64, "0"),
      followed_pubkey: observer,
    }));
    fetcher
      .mockResolvedValueOnce(
        Response.json({
          coverage: "locally_indexed",
          as_of: snapshot,
          items: [
            {
              ...pairs[0],
              status: "present",
              source_event_id: positive.source_event_id,
              published_at: 1577836800,
              first_indexed_at: "2020-01-03T00:00:00Z",
            },
            { ...pairs[1], status: "unknown" },
            {
              ...pairs[2],
              status: "absent",
              source_event_id: positive.source_event_id,
              published_at: 1577836800,
              first_indexed_at: "2020-01-03T00:00:00Z",
            },
          ],
        })
      )
      .mockImplementation(async () => new Response(null, { status: 503 }));
    const result = await readFollowWitnessStep(pairs, budget());
    expect(result.witnesses.map(({ status }) => status)).toEqual([
      "present",
      "absent",
    ]);
    expect(result.issue).toEqual({ reason: "backend_unavailable" });
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: "Bearer ordinary-api-test",
    });
    await expect(
      readFollowWitnessStep(
        Array.from({ length: MAX_DURABLE_FOLLOW_STEP + 1 }, () => pairs[0]!),
        budget()
      )
    ).rejects.toThrow("Too many directed pairs");
  });
});
