import { ArrowLeft, ArrowRight } from "lucide-react";

import { PageHeader } from "~/components/layout/PageHeader";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type { loadAnalyticsPolls } from "./content-formats.server";

const path = "/dashboard/analytics";
const numbers = new Intl.NumberFormat("en");
const percent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
type Polls = Awaited<ReturnType<typeof loadAnalyticsPolls>>;

function pollUrl(id?: string, cursor?: string) {
  const search = new URLSearchParams({ view: "polls" });
  if (id) search.set("poll", id);
  if (cursor) search.set("cursor", cursor);
  return `${path}?${search}`;
}

function PollResult({
  result,
  timezone,
}: {
  result: NonNullable<Polls["result"]>;
  timezone: string;
}) {
  const time = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  });
  const total = result.voters;
  return (
    <article className="border-border bg-surface min-w-0 space-y-4 rounded-xl border p-4 sm:p-5">
      <header className="space-y-1">
        <h2 className="text-h2 wrap-anywhere">
          {result.question || "Poll results"}
        </h2>
        <p className="text-muted text-sm">
          {result.multiple ? "Multiple choice" : "Single choice"}
          {result.ends_at
            ? ` · Scheduled close ${time.format(result.ends_at * 1000)}`
            : ""}
        </p>
      </header>
      {result.status === "observed" && total !== null ? (
        <>
          <p className="font-medium tabular-nums">
            {numbers.format(total)} indexed{" "}
            {total === 1 ? "respondent" : "respondents"}
          </p>
          <ul className="space-y-3">
            {result.options?.map((row) => {
              const share = total ? row.votes / total : 0;
              return (
                <li className="space-y-1.5" key={row.id}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 wrap-anywhere">{row.label}</span>
                    <span className="shrink-0 tabular-nums">
                      {numbers.format(row.votes)} · {percent.format(share)}
                    </span>
                  </div>
                  <div className="bg-border h-2 rounded-full" aria-hidden>
                    <div
                      className="bg-brand-strong h-full rounded-full"
                      style={{ width: `${share * 100}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <details className="text-muted space-y-2 text-sm">
            <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center font-medium">
              How responses were counted
            </summary>
            <p>
              NostrMash counts the latest indexed response per public account
              from the poll’s declared relays. Each option shows its share of
              indexed respondents.
              {result.multiple
                ? " Respondents can choose several options."
                : ""}
            </p>
            <ul className="list-inside list-disc wrap-anywhere">
              {result.scope_relays?.map((relay) => (
                <li key={relay}>{relay}</li>
              ))}
            </ul>
            <p>
              Measured {time.format(new Date(result.measured_at))} · {timezone}
            </p>
          </details>
        </>
      ) : (
        <p className="text-muted text-sm">
          {result.status === "limited"
            ? "This poll exceeded the indexed response limit."
            : "NostrMash could not measure this poll’s response scope."}
        </p>
      )}
      <a
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
        href={`https://nostrmash.com/notes/${result.event_id}`}
      >
        Open poll on NostrMash <ArrowRight size={16} aria-hidden />
      </a>
    </article>
  );
}

export function AnalyticsPollsPage({
  data,
  timezone,
}: {
  data: Polls;
  timezone: string;
}) {
  const date = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: timezone,
  });
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6">
      <AnalyticsLink
        to={`${path}?view=content`}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Content analytics
      </AnalyticsLink>
      <PageHeader
        title="Polls"
        subtitle="Explore responses to your public Nostr polls."
      />
      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <section
          className="border-border bg-surface min-w-0 space-y-2 rounded-xl border p-4"
          aria-label="Your public polls"
        >
          <h2 className="text-h3">Your polls</h2>
          {data.items.length ? (
            <ul className="divide-border divide-y">
              {data.items.map((item) => (
                <li key={item.id}>
                  <AnalyticsLink
                    to={pollUrl(item.id, data.cursor)}
                    className="text-link focus-ring flex min-h-11 flex-col justify-center py-2 text-sm"
                    aria-current={
                      data.selection === item.id ? "true" : undefined
                    }
                  >
                    <span className="line-clamp-2 wrap-anywhere">
                      {item.question}
                    </span>
                    <span className="text-muted text-xs">
                      {date.format(item.at * 1000)}
                    </span>
                  </AnalyticsLink>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted text-sm">
              {data.unavailable
                ? "NostrMash’s poll list is temporarily unavailable."
                : "No indexed polls on this page."}
            </p>
          )}
          <nav className="flex flex-wrap gap-x-4" aria-label="Poll pages">
            {data.cursor ? (
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
                to={pollUrl()}
              >
                Latest polls
              </AnalyticsLink>
            ) : null}
            {data.next ? (
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
                to={pollUrl(undefined, data.next)}
              >
                Older polls
              </AnalyticsLink>
            ) : null}
          </nav>
        </section>
        {data.result ? (
          <PollResult result={data.result} timezone={timezone} />
        ) : (
          <p role="status" className="text-muted text-sm">
            {data.selection
              ? "This poll’s results are currently unavailable for this account."
              : data.items.length
                ? "Choose a poll to see its results."
                : ""}
          </p>
        )}
      </div>
    </div>
  );
}
