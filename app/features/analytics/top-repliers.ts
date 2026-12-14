import type { ReviewWindow, WeeklyEvidence } from "./weekly-review";

export function topRepliers(data: WeeklyEvidence, window: ReviewWindow) {
  const { count, items, status } = data.conversations;
  if (count === null || count !== items.length) return null;
  const accounts = new Map<
    string,
    {
      actor: string;
      works: Set<string>;
      days: Set<number>;
      replies: number;
      latest: number;
      root: string;
    }
  >();
  const seen = new Set<string>();
  for (const reply of items) {
    if (
      reply.actor === data.pubkey ||
      seen.has(reply.id) ||
      reply.at < window.start ||
      reply.at >= window.end
    )
      continue;
    seen.add(reply.id);
    const account = accounts.get(reply.actor) ?? {
      actor: reply.actor,
      works: new Set<string>(),
      days: new Set<number>(),
      replies: 0,
      latest: 0,
      root: reply.root,
    };
    account.works.add(reply.parent);
    account.days.add(
      window.days.findLastIndex((day) => day.startsAt <= reply.at)
    );
    account.replies++;
    if (reply.at >= account.latest) {
      account.latest = reply.at;
      account.root = reply.root;
    }
    accounts.set(reply.actor, account);
  }
  const rows = [...accounts.values()].map(({ works, days, ...row }) => ({
    ...row,
    works: works.size,
    days: days.size,
  }));
  const regular = rows.filter((row) => row.works >= 2 && row.days >= 2);
  return {
    status,
    count: rows.length,
    regular:
      regular.length >= 5 && rows.length - regular.length >= 5
        ? regular.length
        : null,
    byBreadth: regular
      .sort(
        (a, b) =>
          b.works - a.works ||
          b.days - a.days ||
          b.latest - a.latest ||
          a.actor.localeCompare(b.actor)
      )
      .slice(0, 10),
    byReplies: rows
      .sort(
        (a, b) =>
          b.replies - a.replies ||
          b.latest - a.latest ||
          a.actor.localeCompare(b.actor)
      )
      .slice(0, 10),
  };
}
