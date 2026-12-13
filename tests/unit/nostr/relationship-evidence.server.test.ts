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
    request.mockResolvedValueOnce(null);
    outcome = await checkAudienceMembership(owner, [incoming], "incoming");
    expect(outcome).toEqual({ present: [], absent: [], unknown: [incoming] });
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
});
