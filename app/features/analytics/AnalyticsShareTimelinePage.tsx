import { Quote, Repeat2 } from "lucide-react";

import { PageHeader } from "~/components/layout/PageHeader";
import { formatNpubShort } from "~/lib/nostr-conversion";
import { cn } from "~/lib/utils";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type { ShareTimelineView } from "./share-timeline.server";
import { shareWindows, type ShareWindow } from "./share-window";

const count = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function countWithUnit(
  value: number,
  singular: string,
  plural = `${singular}s`
) {
  return `${count.format(value)} ${value === 1 ? singular : plural}`;
}

function ShareComparison({
  event,
  share,
  comparisons,
  selected,
}: {
  event: string;
  share: ShareTimelineView["items"][number];
  comparisons: ShareTimelineView["baseline"];
  selected: boolean;
}) {
  if (!selected) {
    return (
      <AnalyticsLink
        className="text-link focus-ring inline-flex min-h-11 items-center text-sm font-medium"
        to={`/dashboard/analytics?${new URLSearchParams({ view: "shares", event, compare: share.id })}#share-${share.id}`}
      >
        Compare with similar posts
      </AnalyticsLink>
    );
  }
  if (
    !comparisons ||
    comparisons.sample < 10 ||
    comparisons.median === null ||
    comparisons.upper === null
  ) {
    return (
      <p className="text-text-secondary text-sm" role="status">
        At least ten comparable posts with verified coverage are required for a
        24-hour comparison.
      </p>
    );
  }
  return (
    <div
      className="border-border space-y-1 rounded-lg border p-3"
      role="status"
    >
      <h3 className="font-medium">
        {share.interactions !== null && share.interactions > comparisons.upper
          ? "Above the usual range"
          : "Compared with similar posts"}
      </h3>
      <p className="text-text-secondary text-sm">
        Median {count.format(comparisons.median)} interactions and upper
        quartile {count.format(comparisons.upper)} across{" "}
        {count.format(comparisons.sample)} earlier posts. The comparison uses
        the same format and post age, a similar pace before sharing, and
        verified coverage.
      </p>
    </div>
  );
}

export function AnalyticsShareTimelinePage({
  data,
  timezone,
  label,
  hours,
  eventId,
  comparison,
}: {
  data: ShareTimelineView | null;
  timezone: string;
  label: string;
  hours: ShareWindow;
  eventId: string | null;
  comparison: string | null;
}) {
  const date = new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-5 px-4 py-6">
      <AnalyticsLink
        to={
          data
            ? `/dashboard/analytics?view=content&event=${data.id}`
            : "/dashboard/analytics?view=content"
        }
        className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
      >
        ← Content
      </AnalyticsLink>
      <PageHeader
        title="Reposts and quotes"
        subtitle={`${label} · ${timezone}`}
      />
      <p className="text-text-secondary text-sm">
        Follow gains are account-wide observations with unknown referral
        sources.
      </p>
      {eventId ? (
        <nav aria-label="Time after sharing" className="flex flex-wrap gap-2">
          {shareWindows.map((value) => (
            <AnalyticsLink
              key={value}
              to={`/dashboard/analytics?${new URLSearchParams({ view: "shares", event: eventId, hours: String(value) })}`}
              aria-current={value === hours ? "page" : undefined}
              className={cn(
                "focus-ring inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium",
                value === hours
                  ? "border-brand-strong bg-surface text-brand-text"
                  : "border-border text-text-secondary hover:text-text"
              )}
            >
              {value === 1 ? "1 hour" : `${value} hours`}
            </AnalyticsLink>
          ))}
        </nav>
      ) : null}
      {hours < 24 ? (
        <p className="text-text-secondary text-sm">
          Early activity in the first {hours === 1 ? "hour" : `${hours} hours`}{" "}
          after the share.
        </p>
      ) : null}
      {data?.outside_retention || data?.limited ? (
        <p className="text-text-secondary text-sm">
          {data.outside_retention
            ? "The period includes dates outside source retention."
            : "Showing the 20 most recent recorded shares."}
        </p>
      ) : null}
      {data?.items.length ? (
        <ol className="space-y-3">
          {data.items.map((item) => {
            const types = [
              item.replies && countWithUnit(item.replies, "reply", "replies"),
              item.reactions && countWithUnit(item.reactions, "reaction"),
              item.reposts && countWithUnit(item.reposts, "repost"),
              item.zaps && countWithUnit(item.zaps, "zap"),
            ].filter(Boolean);
            return (
              <li
                key={item.id}
                id={`share-${item.id}`}
                className="border-border bg-surface space-y-3 rounded-xl border p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 font-medium">
                    {item.kind === "quote" ? (
                      <Quote size={17} aria-hidden />
                    ) : (
                      <Repeat2 size={17} aria-hidden />
                    )}
                    {item.kind === "quote" ? "Quote" : "Repost"} ·{" "}
                    {formatNpubShort(item.pubkey)}
                  </h2>
                  <time
                    className="text-text-secondary text-xs"
                    dateTime={new Date(item.created_at * 1000).toISOString()}
                  >
                    {date.format(item.created_at * 1000)}
                  </time>
                </div>
                <dl className="border-border grid gap-2 border-t pt-3 sm:grid-cols-3">
                  <div>
                    <dt className="text-text-secondary text-sm">
                      Directly linked to this share
                    </dt>
                    <dd className="text-sm">
                      {types.join(" · ") || "No responses recorded"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary text-sm">
                      Later on the original
                    </dt>
                    <dd className="text-sm">
                      {item.interactions === null
                        ? "Unavailable"
                        : `${countWithUnit(item.interactions, "interaction")} from ${countWithUnit(item.accounts ?? 0, "account")} recorded`}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary text-sm">
                      Later across the account
                    </dt>
                    <dd className="text-sm">
                      {item.followers === null
                        ? "Unavailable"
                        : `${countWithUnit(item.followers, "follow gain")} recorded`}
                    </dd>
                  </div>
                </dl>
                {item.overlap || !item.full_window ? (
                  <p className="text-text-secondary text-xs">
                    {item.overlap
                      ? "Another share overlaps this window."
                      : "The full observation window is unavailable."}
                  </p>
                ) : null}
                {hours === 24 && item.full_window && !item.overlap ? (
                  <ShareComparison
                    event={data.id}
                    share={item}
                    selected={comparison === item.id}
                    comparisons={
                      data.baseline?.share === item.id ? data.baseline : null
                    }
                  />
                ) : null}
                <a
                  href={`https://nostrmash.com/notes/${item.id}`}
                  className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
                >
                  Open {item.kind} on NostrMash
                </a>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-sm">
          {data
            ? "No shares were recorded in the available evidence."
            : "Share evidence is unavailable for this post and period."}
        </p>
      )}
    </div>
  );
}
