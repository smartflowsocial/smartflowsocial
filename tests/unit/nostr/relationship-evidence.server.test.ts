import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() =>
  vi.fn<
    (
      path: string,
      init: { body?: string; method?: string; timeoutMs: number }
    ) => Promise<unknown>
  >()
);
const warning = vi.hoisted(() => vi.fn());
vi.mock("~/features/nostrmash/api.server", () => ({
  nostrmashRequest: request,
}));
vi.mock("~/lib/error-logger.server", () => ({ logWarning: warning }));

import {
  checkAudienceMembership,
  readLocalAudienceRoster,
  RelationshipEvidencePending,
} from "~/features/nostr/relationship-evidence.server";

const owner = "a".repeat(64);
const incoming = "b".repeat(64);
const reciprocal = "c".repeat(64);
const neither = "d".repeat(64);
const unresolved = "e".repeat(64);
const outgoing = "f".repeat(64);
const asOf = "2026-12-13T00:00:00Z";
const id = "1".repeat(64);
interface Pair {
  follower_pubkey: string;
  followed_pubkey: string;
}

function requestPairs(body: string | undefined) {
  return (JSON.parse(body ?? "{}") as { pairs: Pair[] }).pairs;
}
function respond(
  pairs: Pair[],
  status: (p: Pair) => "present" | "absent" | "unknown"
) {
  return {
    status: 200,
    body: {
      coverage: "locally_indexed",
      as_of: asOf,
      items: pairs.map((p) => ({
        ...p,
        status: status(p),
        source_event_id: id,
        published_at: 1577836800,
        first_indexed_at: "2020-01-03T00:00:00Z",
      })),
    },
  };
}

describe("local relationship reads", () => {
  beforeEach(() => {
    request.mockReset();
    warning.mockReset();
  });

  it("uses participant → organizer, accepts old current lists, and distinguishes unknown from known absence", async () => {
    request.mockImplementation(async (_path, init) =>
      respond(requestPairs(init.body), (p) =>
        p.follower_pubkey === unresolved
          ? "unknown"
          : [incoming, reciprocal].includes(p.follower_pubkey)
            ? "present"
            : "absent"
      )
    );
    const result = await checkAudienceMembership(
      owner,
      [incoming, reciprocal, neither, unresolved, outgoing, owner, incoming],
      "incoming"
    );
    expect(result).toEqual({
      present: [incoming, reciprocal],
      absent: [neither, outgoing],
      unknown: [unresolved],
    });
    const [path, init] = request.mock.calls[0]!;
    expect(path).toBe("/api/v1/relationships/batch");
    expect(init.method).toBe("POST");
    expect(requestPairs(init.body)).toEqual(
      [incoming, reciprocal, neither, unresolved, outgoing].map((key) => ({
        follower_pubkey: key,
        followed_pubkey: owner,
      }))
    );
    expect(warning).toHaveBeenCalledWith(
      "Social graph membership evidence pending",
      expect.objectContaining({ evaluatedCount: 5, unknownCount: 1 })
    );
  });

  it("requires both directions for reciprocity and treats one known absent direction as definitive", async () => {
    request.mockImplementation(async (_path, init) =>
      respond(
        requestPairs(init.body),
        ({ follower_pubkey: f, followed_pubkey: t }) => {
          if (
            f === reciprocal ||
            t === reciprocal ||
            f === incoming ||
            t === outgoing
          )
            return "present";
          if (f === unresolved || t === unresolved || f === outgoing)
            return "unknown";
          return "absent";
        }
      )
    );
    const result = await checkAudienceMembership(
      owner,
      [incoming, reciprocal, neither, unresolved, outgoing],
      "mutual"
    );
    expect(result).toEqual({
      present: [reciprocal],
      absent: [incoming, neither],
      unknown: [unresolved, outgoing],
    });
  });

  it("uses bounded batches for a candidate beyond the first 500 and preserves unreturned keys as unknown", async () => {
    const keys = Array.from({ length: 501 }, (_, i) =>
      (i + 2).toString(16).padStart(64, "0")
    );
    request.mockImplementation(async (_path, init) => {
      const pairs = requestPairs(init.body);
      expect(pairs.length).toBeLessThanOrEqual(50);
      return respond(pairs, (p) =>
        p.follower_pubkey === keys[500] ? "present" : "absent"
      );
    });
    let outcome = await checkAudienceMembership(owner, keys, "incoming");
    expect(outcome).toEqual({
      present: [keys[500]],
      absent: keys.slice(0, 500),
      unknown: [],
    });
    expect(request).toHaveBeenCalledTimes(11);
    request.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    outcome = await checkAudienceMembership(owner, [incoming], "incoming");
    expect(outcome).toEqual({
      present: [],
      absent: [],
      unknown: [incoming],
      issue: { reason: "backend_unavailable" },
    });
  });

  it("distinguishes preview pagination from a complete local decision snapshot", async () => {
    request
      .mockResolvedValueOnce({
        status: 200,
        body: {
          consistency: "eventual",
          items: [{ follower_pubkey: incoming }],
          next_cursor: "cursor1",
        },
      })
      .mockResolvedValueOnce({
        status: 200,
        body: {
          consistency: "eventual",
          items: [
            { follower_pubkey: incoming },
            { follower_pubkey: reciprocal },
          ],
        },
      });
    await expect(
      readLocalAudienceRoster(owner, "followers", "preview")
    ).resolves.toEqual({
      complete: true,
      consistency: "rolling",
      coverage: "locally_indexed",
      pubkeys: [incoming, reciprocal],
    });
    expect(request.mock.calls[1]?.[0]).toContain("cursor=cursor1");

    request.mockResolvedValueOnce({
      status: 200,
      body: { consistency: "eventual", items: [{ follower_pubkey: incoming }] },
    });
    await expect(
      readLocalAudienceRoster(owner, "followers", "snapshot")
    ).resolves.toMatchObject({ complete: false });

    request.mockResolvedValueOnce({
      status: 200,
      body: {
        coverage: "locally_indexed",
        consistency: "snapshot",
        complete: false,
        items: [{ follower_pubkey: incoming }],
      },
    });
    await expect(
      readLocalAudienceRoster(owner, "followers", "snapshot")
    ).resolves.toMatchObject({ complete: false });
    expect(request.mock.calls[3]?.[0]).toContain("snapshot=true");
  });
  it("uses the current signed kind-3 roster for outgoing decisions and detects a replaced list", async () => {
    const event = {
      id,
      kind: 3,
      pubkey: owner,
      tags: [
        ["p", outgoing],
        ["p", outgoing],
        ["p", owner],
        ["p", "bad"],
        ["e", incoming],
      ],
    };
    request.mockResolvedValueOnce({ status: 200, body: { event } });
    request.mockImplementationOnce(async (_path, init) =>
      respond(requestPairs(init.body), () => "absent")
    );
    await expect(
      readLocalAudienceRoster(owner, "following", "snapshot")
    ).resolves.toEqual({
      pubkeys: [outgoing],
      complete: true,
      coverage: "locally_indexed",
      consistency: "snapshot",
      sourceEventId: id,
    });
    expect(request.mock.calls[0]?.[0]).toBe(
      `/api/v1/replaceable?pubkey=${owner}&kind=3&identifier=`
    );
    expect(requestPairs(request.mock.calls[1]?.[1].body)).toEqual([
      { follower_pubkey: owner, followed_pubkey: "0".repeat(64) },
    ]);

    request.mockResolvedValueOnce({
      status: 200,
      body: { event: { ...event, id: "2".repeat(64) } },
    });
    request.mockImplementationOnce(async (_path, init) =>
      respond(requestPairs(init.body), () => "absent")
    );
    await expect(
      readLocalAudienceRoster(owner, "following", "snapshot")
    ).resolves.toMatchObject({ complete: false });

    request.mockResolvedValueOnce({ status: 404, body: null });
    await expect(
      readLocalAudienceRoster(owner, "following", "snapshot")
    ).resolves.toMatchObject({ pubkeys: [], complete: false });
  });

  it("does not turn a missing owner list into an empty mutual estimate", async () => {
    request.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await expect(
      readLocalAudienceRoster(owner, "mutuals", "preview")
    ).resolves.toMatchObject({ complete: false, pubkeys: [] });
    expect(request).toHaveBeenCalledTimes(2);

    request.mockResolvedValueOnce({
      status: 200,
      body: {
        coverage: "locally_indexed",
        consistency: "snapshot",
        complete: true,
        evidence: "verified_relationships",
        pubkeys: [reciprocal],
      },
    });
    await expect(
      readLocalAudienceRoster(owner, "mutuals", "snapshot")
    ).resolves.toMatchObject({
      complete: true,
      pubkeys: [reciprocal],
      evidence: "verified_relationships",
    });
    expect(request.mock.calls[2]?.[0]).toContain(
      "mutual-follows?snapshot=true"
    );
  });

  it("stops a paginated preview at a repeated cursor and preserves its coverage state", async () => {
    const page = {
      status: 200,
      body: {
        consistency: "eventual",
        items: [{ follower_pubkey: reciprocal }],
        next_cursor: "repeat",
      },
    };
    request.mockResolvedValue(page);
    await expect(
      readLocalAudienceRoster(owner, "followers", "preview")
    ).resolves.toMatchObject({
      pubkeys: [reciprocal],
      complete: false,
      consistency: "rolling",
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("keeps all pairs unresolved when evidence is duplicated, not requested or missing provenance", async () => {
    request.mockImplementationOnce(async (_path, init) => {
      const pairs = requestPairs(init.body);
      return respond([...pairs, ...pairs], () => "present");
    });
    request.mockResolvedValueOnce(
      respond(
        [{ follower_pubkey: neither, followed_pubkey: owner }],
        () => "present"
      )
    );
    request.mockResolvedValueOnce({
      status: 200,
      body: {
        coverage: "locally_indexed",
        as_of: asOf,
        items: [
          {
            follower_pubkey: incoming,
            followed_pubkey: owner,
            status: "present",
          },
        ],
      },
    });
    for (let i = 0; i < 3; i += 1) {
      await expect(
        checkAudienceMembership(owner, [incoming], "incoming")
      ).resolves.toEqual({ present: [], absent: [], unknown: [incoming] });
    }
  });

  it("separates invalid owners from known empty rosters without issuing a request", async () => {
    await expect(
      readLocalAudienceRoster("invalid", "followers", "preview")
    ).resolves.toMatchObject({ complete: false, pubkeys: [] });
    await expect(
      checkAudienceMembership("invalid", [incoming], "incoming")
    ).resolves.toEqual({
      present: [],
      absent: [],
      unknown: [incoming],
      issue: { reason: "invalid_owner" },
    });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("bounded relationship decisions", () => {
  beforeEach(() => {
    request.mockReset();
    warning.mockReset();
  });

  function candidates(count: number) {
    return Array.from({ length: count }, (_, i) =>
      (i + 2).toString(16).padStart(64, "0")
    );
  }

  it.each([
    ["incoming", 2000],
    ["mutual", 1000],
  ] as const)(
    "does not waste a request on unsupported %s candidate sets",
    async (direction, limit) => {
      const keys = candidates(limit + 1);
      const result = await checkAudienceMembership(owner, keys, direction);
      expect(result).toEqual({
        present: [],
        absent: [],
        unknown: keys,
        issue: { reason: "candidate_limit", limit },
      });
      expect(
        new RelationshipEvidencePending(0, 0, result.issue).message
      ).toContain(`at most ${limit} distinct candidates`);
      expect(request).not.toHaveBeenCalled();
    }
  );

  it("counts unique candidates and verifies the entire supported bound", async () => {
    const keys = candidates(1000);
    request.mockImplementation(async (_path, init) =>
      respond(requestPairs(init.body), () => "present")
    );
    await expect(
      checkAudienceMembership(owner, [...keys, ...keys, owner], "mutual")
    ).resolves.toEqual({ present: keys, absent: [], unknown: [] });
    expect(request).toHaveBeenCalledTimes(40);
    expect(
      request.mock.calls.flatMap(([, init]) => requestPairs(init.body))
    ).toHaveLength(2000);
  });

  it("continues later batches when an early request fails, without authorizing unknowns", async () => {
    const keys = candidates(501);
    let active = 0;
    let peak = 0;
    request.mockImplementation(async (_path, init) => {
      active += 1;
      peak = Math.max(peak, active);
      const pairs = requestPairs(init.body);
      await Promise.resolve();
      active -= 1;
      if (pairs[0]?.follower_pubkey === keys[0]) return { status: 503 };
      return respond(pairs, () => "present");
    });
    await expect(
      checkAudienceMembership(owner, keys, "incoming")
    ).resolves.toEqual({
      present: keys.slice(50),
      absent: [],
      unknown: keys.slice(0, 50),
      issue: { reason: "backend_unavailable" },
    });
    expect(peak).toBe(4);
  });

  it("retries only failed chunks after completing new work", async () => {
    const keys = candidates(101);
    request.mockImplementationOnce(async () => ({ status: 503 }));
    request.mockImplementation(async (_path, init) =>
      respond(requestPairs(init.body), () => "present")
    );
    await expect(
      checkAudienceMembership(owner, keys, "incoming")
    ).resolves.toEqual({
      present: keys,
      absent: [],
      unknown: [],
    });
    const checked = request.mock.calls.map(
      ([, init]) => requestPairs(init.body).length
    );
    expect(checked).toEqual([50, 50, 1, 50]);
    expect(requestPairs(request.mock.calls[0]?.[1].body)).toEqual(
      requestPairs(request.mock.calls[3]?.[1].body)
    );
  });

  it("ends repeated deadline exhaustion explicitly instead of promising an identical retry", async () => {
    const keys = candidates(1000);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      request.mockImplementation(async (_path, init) => {
        await new Promise((resolve) => setTimeout(resolve, init.timeoutMs));
        return null;
      });
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const verification = checkAudienceMembership(owner, keys, "incoming");
        await vi.advanceTimersByTimeAsync(8000);
        const result = await verification;
        expect(result).toMatchObject({
          present: [],
          unknown: keys,
          issue: { reason: "verification_incomplete" },
        });
        expect(
          new RelationshipEvidencePending(0, 0, result.issue).message
        ).toContain("Narrow the scope");
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([404, 405, 501])(
    "reports missing native membership (HTTP %s) as unsupported",
    async (status) => {
      request.mockResolvedValue({ status, body: null });
      await expect(
        checkAudienceMembership(owner, [incoming], "incoming")
      ).resolves.toEqual({
        present: [],
        absent: [],
        unknown: [incoming],
        issue: { reason: "unsupported_backend" },
      });
    }
  );

  it("requires a fresh owner winner that matches the enumerated list, even if all old members are retained", async () => {
    request.mockImplementation(async (_path, init) =>
      respond(requestPairs(init.body), () => "present")
    );
    await expect(
      checkAudienceMembership(owner, [outgoing], "outgoing", "2".repeat(64))
    ).resolves.toEqual({ present: [], absent: [], unknown: [outgoing] });
  });

  it("rejects a target's mixed owner winners across independently read chunks", async () => {
    const keys = candidates(51);
    request.mockImplementation(async (_path, init) => {
      const pairs = requestPairs(init.body);
      const answer = respond(pairs, () => "present");
      if (pairs.length === 1)
        answer.body.items[0]!.source_event_id = "2".repeat(64);
      return answer;
    });
    await expect(
      checkAudienceMembership(owner, keys, "outgoing")
    ).resolves.toEqual({ present: [], absent: [], unknown: keys });
  });

  it("identifies local snapshot caps and separates them from pending evidence", async () => {
    const page = {
      coverage: "locally_indexed",
      consistency: "snapshot",
      complete: false,
      evidence: "verified_relationships",
      pubkeys: [reciprocal],
    };
    request.mockResolvedValueOnce({
      status: 200,
      body: { ...page, incomplete_reason: "roster_limit" },
    });
    request.mockResolvedValueOnce({
      status: 200,
      body: { ...page, incomplete_reason: "relationship_evidence_pending" },
    });
    await expect(
      readLocalAudienceRoster(owner, "mutuals", "snapshot")
    ).resolves.toMatchObject({
      complete: false,
      issue: { reason: "roster_limit", limit: 1000 },
    });
    const pending = await readLocalAudienceRoster(owner, "mutuals", "snapshot");
    expect(pending.complete).toBe(false);
    expect(pending.issue).toBeUndefined();
  });

  it("reports rolling follower evidence as projected scope and refuses an unversioned mutual snapshot", async () => {
    request.mockResolvedValueOnce({
      status: 200,
      body: {
        coverage: "locally_indexed",
        consistency: "snapshot",
        complete: true,
        evidence: "projected_edges",
        items: [{ follower_pubkey: incoming }],
      },
    });
    await expect(
      readLocalAudienceRoster(owner, "followers", "snapshot")
    ).resolves.toMatchObject({
      complete: true,
      evidence: "projected_edges",
      pubkeys: [incoming],
    });
    request.mockResolvedValueOnce({
      status: 200,
      body: {
        coverage: "locally_indexed",
        consistency: "snapshot",
        complete: true,
        pubkeys: [incoming],
      },
    });
    await expect(
      readLocalAudienceRoster(owner, "mutuals", "snapshot")
    ).resolves.toMatchObject({
      complete: false,
      issue: { reason: "unsupported_backend" },
    });
  });
});
