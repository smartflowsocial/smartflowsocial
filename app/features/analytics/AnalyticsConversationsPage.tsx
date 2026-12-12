import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { formatNpubShort } from "~/lib/nostr-conversion";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type { loadConversationActivity } from "./conversations-activity.server";

const path = "/dashboard/analytics";
const field =
  "border-border bg-surface focus-ring min-h-11 w-full rounded-lg border px-3 text-sm";

type ConversationActivity = Awaited<
  ReturnType<typeof loadConversationActivity>
>;

function ConversationEntries({
  items,
  date,
}: {
  items: ConversationActivity["items"];
  date: Intl.DateTimeFormat;
}) {
  const groups = new Map<string, ConversationActivity["items"]>();
  for (const item of items) {
    const group = item.root ?? item.id;
    const members = groups.get(group);
    if (members) members.push(item);
    else groups.set(group, [item]);
  }
  return (
    <ul className="divide-border divide-y">
      {[...groups].map(([id, members]) => (
        <li key={id} className="space-y-2 py-3">
          {members.some((item) => item.root === id) ? (
            <a
              className="text-link focus-ring inline-flex min-h-11 items-center text-sm font-medium"
              href={`https://nostrmash.com/notes/${id}`}
            >
              Open thread or quoted note
            </a>
          ) : null}
          <ul className="space-y-2">
            {members.map((item) => (
              <li
                key={item.id}
                className="border-border grid gap-1 border-l pl-3"
              >
                <a
                  className="text-link focus-ring inline-flex min-h-11 w-fit items-center text-sm"
                  href={`https://nostrmash.com/notes/${item.id}`}
                >
                  {item.type === "mention"
                    ? "Open mention"
                    : item.type === "quote"
                      ? "Open quote"
                      : "Open reply branch"}
                </a>
                {item.excerpt ? (
                  <p className="line-clamp-3 text-sm wrap-anywhere">
                    {item.excerpt}
                  </p>
                ) : null}
                <p className="text-muted text-xs">
                  {formatNpubShort(item.actor)} · {date.format(item.at * 1000)}
                </p>
                {item.type !== "quote" && item.parent && item.parent !== id ? (
                  <a
                    className="text-link focus-ring inline-flex min-h-11 w-fit items-center text-xs"
                    href={`https://nostrmash.com/notes/${item.parent}`}
                  >
                    Open parent reply
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export function AnalyticsConversationsPage({
  data,
}: {
  data: ConversationActivity;
}) {
  const { range, mode } = data;
  const scope = new URLSearchParams({
    view: "conversation-activity",
    mode,
    from: range.from,
    to: range.to,
  });
  const date = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: range.timezone,
  });
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <PageHeader
        title="Conversation activity"
        subtitle={`NostrMash index · ${range.timezone}`}
      />
      <AnalyticsLink
        to={`${path}?view=conversations`}
        className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
      >
        ← Weekly conversations
      </AnalyticsLink>
      <Form method="get" className="grid gap-3 sm:grid-cols-4">
        <input type="hidden" name="view" value="conversation-activity" />
        <label className="text-sm">
          Activity
          <select className={field} name="mode" key={mode} defaultValue={mode}>
            <option value="received">Mentions and quotes</option>
            <option value="authored">Your replies across clients</option>
          </select>
        </label>
        <label className="min-w-0 text-sm">
          From
          <input
            type="date"
            className={field}
            name="from"
            key={range.from}
            defaultValue={range.from}
          />
        </label>
        <label className="min-w-0 text-sm">
          Through
          <input
            type="date"
            className={field}
            name="to"
            key={range.to}
            defaultValue={range.to}
          />
        </label>
        <button type="submit" className={`${field} self-end font-medium`}>
          Apply dates
        </button>
      </Form>
      {range.error ? (
        <p role="alert" className="text-sm">
          {range.error}
        </p>
      ) : null}
      <section className="border-border bg-surface space-y-3 rounded-xl border p-4">
        <h2 className="text-h3">
          {mode === "received" ? "Mentions and quotes" : "Replies you wrote"}
        </h2>
        <p className="text-muted text-sm">
          {data.unavailable
            ? "NostrMash activity is temporarily unavailable."
            : "Browse public activity seen by NostrMash for this date range."}
        </p>
        {data.items.length ? (
          <ConversationEntries items={data.items} date={date} />
        ) : !data.unavailable ? (
          <p className="text-sm">No matching public events on this page.</p>
        ) : null}
        <nav
          className="flex flex-wrap gap-4"
          aria-label="Conversation activity pages"
        >
          {data.cursor ? (
            <AnalyticsLink
              className="text-link focus-ring text-sm"
              to={`${path}?${scope}`}
            >
              Back to latest
            </AnalyticsLink>
          ) : null}
          {data.next ? (
            <AnalyticsLink
              className="text-link focus-ring text-sm"
              to={`${path}?${scope}&cursor=${encodeURIComponent(data.next)}`}
            >
              Scan earlier activity
            </AnalyticsLink>
          ) : null}
        </nav>
      </section>
    </div>
  );
}
