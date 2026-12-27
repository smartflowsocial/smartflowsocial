import { ArrowLeft } from "lucide-react";
import { useSearchParams } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Avatar, AvatarFallback, AvatarImage } from "~/components/ui/avatar";
import { formatNpubShort } from "~/lib/nostr-conversion";
import { cn } from "~/lib/utils";

import { AnalyticsLink } from "./AnalyticsNavigation";
import { accountSorts } from "./top-accounts";
import type { TopAccountsView } from "./top-accounts.server";
import type { ReviewWindow } from "./weekly-review";

const labels = {
  regular: "Regular participants",
  replies: "Most replies",
  reactions: "Most reactions",
  reposts: "Most reposts",
  quotes: "Most quotes",
};

const number = new Intl.NumberFormat();

export function AnalyticsTopAccountsPage({
  rankings,
  window,
  needsProviderConfiguration,
}: {
  rankings: TopAccountsView | null;
  needsProviderConfiguration?: boolean;
  window: ReviewWindow;
}) {
  const [search] = useSearchParams();
  const sort =
    accountSorts.find((value) => value === search.get("accountSort")) ??
    "regular";
  const date = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: window.timezone,
  });
  const rows = rankings?.rows.filter((row) => row.name === sort) ?? [];
  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-5 px-4 py-6">
      <AnalyticsLink
        to="/dashboard/analytics?view=audience"
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Audience
      </AnalyticsLink>
      <PageHeader
        title="Top accounts"
        subtitle={`${window.label} · ${window.timezone}`}
      />
      {!rankings ? (
        <p>
          {needsProviderConfiguration
            ? "Account rankings require a NostrMash provider with creator analytics and an operator-configured creator analytics token. "
            : "Account rankings are unavailable for this period. "}
          <AnalyticsLink
            className="text-link underline"
            to="/dashboard/analytics?view=audience"
          >
            See weekly reply evidence
          </AnalyticsLink>
        </p>
      ) : (
        <>
          <p className="text-text-secondary text-sm">
            {number.format(rankings.accounts)} distinct accounts with recorded
            public interactions.
            {rankings.regular === null
              ? ""
              : ` ${number.format(rankings.regular)} participated on multiple posts across multiple days.`}
          </p>
          <nav aria-label="Rank accounts by" className="flex flex-wrap gap-2">
            {accountSorts.map((value) => (
              <AnalyticsLink
                key={value}
                to={`/dashboard/analytics?${new URLSearchParams({ view: "accounts", accountSort: value })}`}
                aria-current={value === sort ? "page" : undefined}
                className={cn(
                  "focus-ring inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium",
                  value === sort
                    ? "border-brand-strong bg-surface text-brand-text"
                    : "border-border text-text-secondary hover:text-text"
                )}
              >
                {labels[value]}
              </AnalyticsLink>
            ))}
          </nav>
          {rows.length ? (
            <ol className="border-border bg-surface divide-border divide-y rounded-xl border px-4">
              {rows.map((row) => {
                const name = row.nameLabel ?? formatNpubShort(row.actor);
                return (
                  <li
                    key={row.actor}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar aria-hidden>
                        {row.picture ? (
                          <AvatarImage
                            src={row.picture}
                            alt=""
                            referrerPolicy="no-referrer"
                          />
                        ) : null}
                        <AvatarFallback>
                          {name.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 space-y-1">
                        <p className="font-medium wrap-anywhere">{name}</p>
                        <p className="text-text-secondary text-sm">
                          {number.format(row.works)} posts ·{" "}
                          {number.format(row.days)} active days ·{" "}
                          {date.format(row.evidence_at * 1000)}
                        </p>
                      </div>
                    </div>
                    <div className="text-text-secondary text-sm">
                      {number.format(row.replies)} replies ·{" "}
                      {number.format(row.reactions)} reactions ·{" "}
                      {number.format(row.reposts)} reposts ·{" "}
                      {number.format(row.quotes)} quotes
                    </div>
                    <AnalyticsLink
                      className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
                      to={`/dashboard/analytics?view=content&event=${row.work}`}
                      restoreFocusOnBack={`top-account-${row.actor}`}
                    >
                      View post
                    </AnalyticsLink>
                    {row.name === "replies" || row.name === "quotes" ? (
                      <a
                        className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
                        href={`https://nostrmash.com/notes/${row.event}`}
                      >
                        Open {row.name === "quotes" ? "quote" : "reply"}
                      </a>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p>No accounts matched this ranking in the recorded activity.</p>
          )}
        </>
      )}
    </div>
  );
}
