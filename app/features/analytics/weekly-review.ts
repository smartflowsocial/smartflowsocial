import type { WeeklyProvenance } from "./weekly-coverage";

export type Family = "conversations" | "support";
export const weeklyFocusOptions = [
  "highlights",
  "conversations",
  "support",
  "distribution",
] as const;
export type Focus = (typeof weeklyFocusOptions)[number];

export function isFocus(value: unknown): value is Focus {
  return weeklyFocusOptions.some((focus) => focus === value);
}

export interface Reply {
  id: string;
  at: number;
  actor: string;
  root: string;
  parent: string;
  excerpt: string;
  parent_excerpt: string;
}

export interface Receipt {
  id: string;
  at: number;
  sats: number;
  target: "profile" | "work" | "unknown";
  target_id: string;
  public_sender?: string;
}

export type Evidence<T> =
  | { status: "covered" | "observed"; count: number; items: T[] }
  | { status: "pending" | "limited"; count: null; items: [] };

export interface WeeklyEvidence {
  pubkey: string;
  start: number;
  end: number;
  revision: string;
  coverage_start: number;
  provenance?: WeeklyProvenance | null;
  support_public_attribution?: boolean;
  conversations: Evidence<Reply>;
  support: Evidence<Receipt>;
}

export interface Activity {
  id: string;
  family: Family;
  name: string;
  events: number;
  accounts: number;
  sats: number;
  buckets: number[];
  activeDays: number;
  latest: number;
}

export interface ReviewWindow {
  timezone: string;
  days: Array<{ startsAt: number; label: string }>;
  start: number;
  end: number;
  label: string;
}

export const WEEKLY_RULE_VERSION = 1;

export function weeklyActivities(
  evidence: WeeklyEvidence,
  window: ReviewWindow
): Activity[] {
  const groups = new Map<string, Reply[]>();
  for (const reply of evidence.conversations.items) {
    const group = groups.get(reply.root);
    if (group) group.push(reply);
    else groups.set(reply.root, [reply]);
  }
  const bucketsFor = <T extends { at: number }>(
    items: T[],
    measure: (item: T) => number
  ) => {
    const buckets = Array<number>(7).fill(0);
    for (const item of items) {
      const index = window.days.findLastIndex((day) => day.startsAt <= item.at);
      if (index >= 0) buckets[index] = (buckets[index] ?? 0) + measure(item);
    }
    return buckets;
  };
  const activities = Array.from(groups, ([id, replies]): Activity => {
    const buckets = bucketsFor(replies, () => 1);
    const parent = replies.find((reply) => reply.parent === id) ?? replies[0];
    return {
      id,
      family: "conversations",
      name: parent?.parent_excerpt.trim()
        ? parent.parent_excerpt.trim()
        : "Nostr conversation",
      buckets,
      events: replies.length,
      accounts: new Set(replies.map((reply) => reply.actor)).size,
      sats: 0,
      activeDays: buckets.filter(Boolean).length,
      latest: Math.max(...replies.map((reply) => reply.at)),
    };
  });
  const receipts = evidence.support.items;
  if (receipts.length > 0) {
    const buckets = bucketsFor(receipts, (receipt) => receipt.sats);
    activities.push({
      id: "support",
      family: "support",
      name: "Zaps received",
      buckets,
      events: receipts.length,
      accounts: 0,
      sats: buckets.reduce((total, number) => total + number, 0),
      activeDays: buckets.filter(Boolean).length,
      latest: Math.max(...receipts.map((receipt) => receipt.at)),
    });
  }
  return activities;
}

export function selectWeeklyInsight(
  activities: Activity[],
  focus: Focus,
  dismissed: string[],
  allow: { conversations: boolean; support: boolean }
) {
  const ranked = activities.filter((item) => {
    if (!allow[item.family] || dismissed.includes(item.id)) return false;
    const signal = item.family === "support" ? item.events : item.accounts;
    return signal >= (focus === item.family ? 1 : 2);
  });
  const newestFirst = (a: Activity, b: Activity) =>
    b.latest - a.latest || a.id.localeCompare(b.id);
  const recency = [...ranked].sort(newestFirst)[0]?.id ?? null;
  ranked.sort(
    (a, b) =>
      Number(b.family === focus) - Number(a.family === focus) ||
      Math.min(b.activeDays, 3) - Math.min(a.activeDays, 3) ||
      newestFirst(a, b)
  );
  return { ranked, recency };
}

export function weeklyTotals(data: WeeklyEvidence, window: ReviewWindow) {
  const countByDay = (items: Array<{ at: number; value: number }>) =>
    window.days.map((day, index) => {
      const end = window.days[index + 1]?.startsAt ?? window.end;
      return items.reduce(
        (total, item) =>
          item.at >= day.startsAt && item.at < end ? total + item.value : total,
        0
      );
    });
  const replyDays =
    data.conversations.count !== null
      ? countByDay(
          data.conversations.items.map((item) => ({ at: item.at, value: 1 }))
        )
      : null;
  const satsDays =
    data.support.count !== null
      ? countByDay(
          data.support.items.map((item) => ({ at: item.at, value: item.sats }))
        )
      : null;
  return {
    conversations: data.conversations.status,
    support: data.support.status,
    replyDays,
    satsDays,
    replies: data.conversations.count,
    receipts: data.support.count,
    sats: satsDays?.reduce((total, value) => total + value, 0) ?? null,
  };
}

export type WeeklyTotals = ReturnType<typeof weeklyTotals> & {
  provenance?: WeeklyProvenance | null;
};

export function weeklyAudience(current: Reply[], previous: Reply[] | null) {
  const active = new Set(current.map((reply) => reply.actor));
  if (!previous)
    return { active: active.size, returning: null, onlyThisWeek: null };
  const lastWeek = new Set(previous.map((reply) => reply.actor));
  const returning = [...active].filter((actor) => lastWeek.has(actor)).length;
  return {
    active: active.size,
    returning,
    onlyThisWeek: active.size - returning,
  };
}

function publicSupporters(receipts: Receipt[]) {
  return new Set(
    receipts.flatMap((receipt) =>
      receipt.public_sender ? [receipt.public_sender] : []
    )
  );
}

export function supportParticipants(
  current: Receipt[],
  previous: Receipt[] | null
) {
  const people = publicSupporters(current);
  const before = previous ? publicSupporters(previous) : null;
  const total = current.reduce((sum, receipt) => sum + receipt.sats, 0);
  const largest = current.reduce(
    (max, receipt) => Math.max(max, receipt.sats),
    0
  );
  return {
    accounts: people.size,
    returning: before
      ? [...people].filter((pubkey) => before.has(pubkey)).length
      : null,
    largestShare: total > 0 ? largest / total : null,
  };
}

export function rankPublicSupporters(receipts: Receipt[], owner: string) {
  const people = new Map<
    string,
    { actor: string; receipts: number; sats: number; latest: number }
  >();
  const seen = new Set<string>();
  for (const receipt of receipts) {
    const actor = receipt.public_sender;
    if (
      !actor ||
      actor === owner ||
      seen.has(receipt.id) ||
      receipt.sats <= 0 ||
      receipt.target === "unknown" ||
      (receipt.target === "work" && !receipt.target_id)
    )
      continue;
    seen.add(receipt.id);
    const person = people.get(actor) ?? {
      actor,
      receipts: 0,
      sats: 0,
      latest: 0,
    };
    person.receipts++;
    person.sats += receipt.sats;
    person.latest = Math.max(person.latest, receipt.at);
    people.set(actor, person);
  }
  return [...people.values()]
    .sort(
      (a, b) =>
        b.sats - a.sats ||
        b.receipts - a.receipts ||
        b.latest - a.latest ||
        a.actor.localeCompare(b.actor)
    )
    .slice(0, 10)
    .map(({ actor, receipts, sats }) => ({ actor, receipts, sats }));
}

export type SupportRank = "sats" | "receipts" | "supporters" | "returning";

export function supportByWork(
  receipts: Receipt[],
  hasAttribution: boolean,
  previous: Receipt[] | null = null
) {
  const priorSenders =
    hasAttribution && previous ? publicSupporters(previous) : null;
  const grouped = new Map<string, Receipt[]>();
  for (const receipt of receipts) {
    if (receipt.target !== "work" || !receipt.target_id) continue;
    const work = grouped.get(receipt.target_id);
    if (work) work.push(receipt);
    else grouped.set(receipt.target_id, [receipt]);
  }
  return [...grouped].map(([id, work]) => {
    const accounts = publicSupporters(work);
    const sats = work.reduce((total, receipt) => total + receipt.sats, 0);
    const largest = work.reduce(
      (max, receipt) => Math.max(max, receipt.sats),
      0
    );
    const returning = priorSenders
      ? [...accounts].filter((sender) => priorSenders.has(sender)).length
      : null;
    const first = accounts.size - (returning ?? 0);
    const revealReturning =
      returning !== null &&
      (returning === 0 || returning >= 5) &&
      (first === 0 || first >= 5);
    return {
      id,
      sats,
      receipts: work.length,
      supporters: hasAttribution ? accounts.size : null,
      returning: revealReturning ? returning : null,
      largestShare: sats > 0 ? largest / sats : null,
    };
  });
}
