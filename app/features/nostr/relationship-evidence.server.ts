import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { logWarning } from "~/lib/error-logger.server";

const pubkey = z.string().regex(/^[0-9a-f]{64}$/);
const pair = z.object({ follower_pubkey: pubkey, followed_pubkey: pubkey });
const evidence = pair.extend({
  status: z.enum(["present", "absent", "unknown"]),
  reason: z
    .enum([
      "missing_contact_list",
      "projection_pending",
      "projection_inconsistent",
      "winner_conflict",
      "deleted_winner",
    ])
    .optional(),
  source_event_id: pubkey.optional(),
  published_at: z.int().optional(),
  first_indexed_at: z.iso.datetime({ offset: true }).optional(),
});
const reply = z.object({
  coverage: z.literal("locally_indexed"),
  as_of: z.iso.datetime({ offset: true }),
  items: z.array(evidence).max(50),
});

type Pair = z.infer<typeof pair>;
type Evidence = z.infer<typeof evidence>;

const PAIRS_PER_REQUEST = 50;
const MAX_CHECKED_PAIRS = 2_000;
const DECISION_DEADLINE_MS = 8_000;
const READ_TIMEOUT_MS = 2_000;

function pairKey({ follower_pubkey, followed_pubkey }: Pair) {
  return `${follower_pubkey}:${followed_pubkey}`;
}

async function readEvidence(pairs: Pair[], deadline: number) {
  const found = new Map<string, Evidence>();
  for (let i = 0; i < pairs.length; i += PAIRS_PER_REQUEST) {
    const timeoutMs = Math.min(READ_TIMEOUT_MS, deadline - Date.now());
    if (timeoutMs < 1) break;
    const batch = pairs.slice(i, i + PAIRS_PER_REQUEST);
    const response = await nostrmashRequest("/api/v1/relationships/batch", {
      method: "POST",
      body: JSON.stringify({ pairs: batch }),
      timeoutMs,
    });
    if (response?.status !== 200) break;
    const parsed = reply.safeParse(response.body);
    if (!parsed.success) break;

    const expected = new Set(batch.map((p) => pairKey(p)));
    const received = new Map<string, Evidence>();
    for (const item of parsed.data.items) {
      const key = pairKey(item);
      if (!expected.has(key) || received.has(key)) {
        received.clear();
        break;
      }
      received.set(key, item);
    }
    for (const [key, item] of received) {
      if (
        item.status === "unknown" ||
        (item.source_event_id &&
          item.published_at !== undefined &&
          item.first_indexed_at)
      ) {
        found.set(key, item);
      }
    }
  }
  return found;
}

export class RelationshipEvidencePending extends Error {
  constructor(
    public readonly unknownCount?: number,
    public readonly evaluatedCount?: number
  ) {
    super(
      unknownCount
        ? `Relationship evidence is pending for ${unknownCount} of ${evaluatedCount ?? unknownCount} accounts. Retry before finalizing.`
        : "The locally indexed audience is incomplete or unavailable. Retry before finalizing."
    );
    this.name = "RelationshipEvidencePending";
  }
}

/** Read decisions for explicit candidates against an owner. Old current lists
 * remain evidence. Backend availability and local winner conflicts can defer a
 * decision. Reciprocity requires two present directions. */
export async function checkAudienceMembership(
  owner: string,
  candidates: readonly string[],
  direction: "incoming" | "outgoing" | "mutual"
) {
  const keys = [
    ...new Set(candidates.map((candidate) => candidate.toLowerCase())),
  ].filter((candidate) => candidate !== owner);
  const pairs: Pair[] = [];
  if (pubkey.safeParse(owner).success) {
    for (const candidate of keys) {
      if (!pubkey.safeParse(candidate).success) continue;
      const directions = direction === "mutual" ? 2 : 1;
      if (pairs.length + directions > MAX_CHECKED_PAIRS) break;
      if (direction !== "outgoing")
        pairs.push({ follower_pubkey: candidate, followed_pubkey: owner });
      if (direction !== "incoming")
        pairs.push({ follower_pubkey: owner, followed_pubkey: candidate });
    }
  }
  const found = await readEvidence(pairs, Date.now() + DECISION_DEADLINE_MS);
  const present: string[] = [];
  const absent: string[] = [];
  const unknown: string[] = [];
  const unknownReasons: Record<string, number> = {};
  for (const candidate of keys) {
    const incoming = found.get(
      pairKey({ follower_pubkey: candidate, followed_pubkey: owner })
    );
    const outgoing = found.get(
      pairKey({ follower_pubkey: owner, followed_pubkey: candidate })
    );
    const needed =
      direction === "mutual"
        ? [incoming, outgoing]
        : [direction === "incoming" ? incoming : outgoing];
    if (needed.some((item) => item?.status === "absent")) {
      absent.push(candidate);
    } else if (needed.every((item) => item?.status === "present")) {
      present.push(candidate);
    } else {
      unknown.push(candidate);
      const reason =
        needed.find((item) => item?.status === "unknown")?.reason ??
        "read_or_budget_unavailable";
      unknownReasons[reason] = (unknownReasons[reason] ?? 0) + 1;
    }
  }
  if (unknown.length > 0) {
    logWarning("Social graph membership evidence pending", {
      direction,
      evaluatedCount: keys.length,
      unknownCount: unknown.length,
      unknownReasons,
    });
  }
  return { present, absent, unknown };
}

const cursor = z.string().min(1).max(500).optional();
const completeness = {
  coverage: z.literal("locally_indexed").optional(),
  consistency: z.enum(["eventual", "snapshot"]),
  complete: z.boolean().optional(),
  next_cursor: cursor,
};
const followerPage = z.object({
  ...completeness,
  items: z.array(z.object({ follower_pubkey: pubkey })).max(1_000),
});
const mutualPage = z.object({
  ...completeness,
  pubkeys: z.array(pubkey).max(1_000),
});
const kind3 = z.object({
  event: z.object({
    id: pubkey,
    pubkey,
    kind: z.literal(3),
    tags: z.array(z.array(z.string())),
  }),
});

export interface LocalAudienceRoster {
  pubkeys: string[];
  complete: boolean;
  consistency: "snapshot" | "rolling";
  coverage: "locally_indexed";
}

async function readOwnerEvidence(owner: string, deadline: number) {
  // Select a distinct key so even an empty list has a directional probe.
  const target = owner === "0".repeat(64) ? "1".repeat(64) : "0".repeat(64);
  const check = { follower_pubkey: owner, followed_pubkey: target };
  return (await readEvidence([check], deadline)).get(pairKey(check));
}

async function readFollowingRoster(
  owner: string,
  deadline: number
): Promise<LocalAudienceRoster> {
  const coverage = "locally_indexed";
  const consistency = "snapshot";
  const pubkeys = new Set<string>();
  const list = await nostrmashRequest(
    `/api/v1/replaceable?pubkey=${owner}&kind=3&identifier=`,
    { timeoutMs: READ_TIMEOUT_MS }
  );
  const parsed = kind3.safeParse(list?.body);
  if (
    list?.status !== 200 ||
    !parsed.success ||
    parsed.data.event.pubkey !== owner
  )
    return { pubkeys: [], complete: false, coverage, consistency };
  const contact = parsed.data.event;
  // Check that the signed payload still names the projected local winner.
  const checked = await readOwnerEvidence(owner, deadline);
  const complete =
    checked !== undefined &&
    checked.status !== "unknown" &&
    checked.source_event_id === contact.id;
  for (const [name, target] of contact.tags) {
    if (
      name === "p" &&
      target !== owner &&
      pubkey.safeParse(target).success &&
      target
    )
      pubkeys.add(target);
  }
  return {
    pubkeys: [...pubkeys].slice(0, 1_000),
    complete: complete && pubkeys.size <= 1_000,
    coverage,
    consistency,
  };
}

async function readAudiencePage(
  owner: string,
  endpoint: "followers" | "mutual-follows",
  mode: "snapshot" | "preview",
  after: string | undefined,
  timeoutMs: number
) {
  const params = new URLSearchParams(
    mode === "snapshot" ? { snapshot: "true" } : { limit: "100" }
  );
  if (after) params.set("cursor", after);
  const response = await nostrmashRequest(
    `/api/v1/users/${owner}/${endpoint}?${params}`,
    { timeoutMs }
  );
  if (response?.status !== 200) return null;
  const parsed =
    endpoint === "followers"
      ? followerPage.safeParse(response.body)
      : mutualPage.safeParse(response.body);
  if (!parsed.success) return null;
  const data = parsed.data;
  const candidates =
    "items" in data
      ? data.items.map((row) => row.follower_pubkey)
      : data.pubkeys;
  if (mode === "preview" && candidates.length > 100) return null;
  return { ...data, candidates };
}

export async function readLocalAudienceRoster(
  owner: string,
  direction: "followers" | "mutuals" | "following",
  mode: "snapshot" | "preview"
): Promise<LocalAudienceRoster> {
  const pubkeys = new Set<string>();
  const coverage = "locally_indexed";
  const deadline = Date.now() + DECISION_DEADLINE_MS;
  const consistency =
    mode === "snapshot" || direction === "following" ? "snapshot" : "rolling";
  if (!pubkey.safeParse(owner).success)
    return { pubkeys: [], complete: false, coverage, consistency };

  if (direction === "following") return readFollowingRoster(owner, deadline);

  if (direction === "mutuals") {
    // A missing owner's list cannot establish an empty reciprocal roster.
    const item = await readOwnerEvidence(owner, deadline);
    if (!item || item.status === "unknown")
      return { pubkeys: [], complete: false, coverage, consistency };
  }

  const endpoint = direction === "followers" ? "followers" : "mutual-follows";
  const visited = new Set<string>();
  let next: string | undefined;
  let complete = false;
  const pageBudget = mode === "snapshot" ? 1 : 10;
  for (let i = 0; i < pageBudget; i += 1) {
    const timeoutMs = Math.min(READ_TIMEOUT_MS, deadline - Date.now());
    if (timeoutMs < 1) break;
    const data = await readAudiencePage(owner, endpoint, mode, next, timeoutMs);
    if (!data) break;
    const { candidates } = data;
    for (const candidate of candidates)
      if (candidate !== owner) pubkeys.add(candidate);
    if (mode === "snapshot") {
      complete =
        data.coverage === coverage &&
        data.consistency === "snapshot" &&
        data.complete === true &&
        !data.next_cursor;
      break;
    }
    if (!data.next_cursor) {
      complete = true;
      break;
    }
    if (visited.has(data.next_cursor)) break;
    visited.add(data.next_cursor);
    next = data.next_cursor;
  }

  return { pubkeys: [...pubkeys], complete, consistency, coverage };
}
