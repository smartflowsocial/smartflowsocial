import { Quote, Repeat2 } from "lucide-react";

import { PageHeader } from "~/components/layout/PageHeader";
import { formatNpubShort } from "~/lib/nostr-conversion";
import { cn } from "~/lib/utils";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type {
  QuoteParticipationView,
  ShareFollowSequence,
  ShareTimelineView,
} from "./share-timeline.server";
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
        {share.interactions !== null &&
        share.interactions > comparisons.upper &&
        share.interactions - comparisons.median >= 10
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

const participationStatus = {
  expired: "This quote is outside the source’s retained history.",
  pending:
    "The first-day reply intake and full seven-day follow-up window are still open.",
  unconfirmed: "The source could not verify coverage for the whole window.",
  limited: "This quote exceeded the measurement limit for a complete group.",
  suppressed: "The group is too small to display.",
  split_withheld: "Too few accounts in one outcome group to display the split.",
};

function QuoteFollowUp({
  event,
  quote,
  selected,
  data,
  hours,
}: {
  event: string;
  quote: string;
  selected: boolean;
  data: QuoteParticipationView;
  hours: ShareWindow;
}) {
  if (!selected)
    return (
      <AnalyticsLink
        className="text-link focus-ring inline-flex min-h-11 items-center text-sm font-medium"
        to={`/dashboard/analytics?${new URLSearchParams({ view: "shares", event, hours: String(hours), cohort: quote })}#share-${quote}`}
      >
        See participation after the quote
      </AnalyticsLink>
    );
  return (
    <section
      className="border-border space-y-1 rounded-lg border p-3"
      aria-label="Participation after the quote"
    >
      <h3 className="font-medium">Participation after the quote</h3>
      {data?.status === "covered" &&
      data.eligible !== null &&
      data.engaged_again !== null ? (
        <p className="text-sm">
          {count.format(data.engaged_again)} of{" "}
          {countWithUnit(data.eligible, "replier")} interacted with another post
          by this creator within seven days of their first reply.
        </p>
      ) : (
        <p className="text-text-secondary text-sm" role="status">
          {data && data.status !== "covered"
            ? participationStatus[data.status]
            : "Participation evidence is unavailable."}
          {data?.status === "split_withheld" && data.eligible !== null
            ? ` ${countWithUnit(data.eligible, "eligible replier")} in the first day.`
            : ""}
        </p>
      )}
      <p className="text-text-secondary text-xs">
        Starts with distinct accounts that publicly replied to the quote in its
        first 24 hours. The result describes observed activity on other posts.
      </p>
    </section>
  );
}

const followStatus = {
  expired: "This share is outside the source’s retained history.",
  pending: "The 24-hour observation is still settling.",
  overlap: "Another share overlaps this window.",
  unconfirmed: "The source could not verify coverage for the full 24 hours.",
  limited: "This share exceeded the measurement limit for a complete group.",
  suppressed: "The group is too small to display.",
  ordering_unconfirmed:
    "Some contact-list observations cannot establish the order of the interaction and the follow.",
  split_withheld: "Too few accounts in one outcome group to display the split.",
};

function ShareFollowEvidence({
  event,
  share,
  selected,
  data,
}: {
  event: string;
  share: string;
  selected: boolean;
  data: ShareFollowSequence | null;
}) {
  if (!selected) {
    return (
      <AnalyticsLink
        className="text-link focus-ring inline-flex min-h-11 items-center text-sm font-medium"
        to={`/dashboard/analytics?${new URLSearchParams({ view: "shares", event, follow: share })}#share-${share}`}
      >
        Check follows after interacting
      </AnalyticsLink>
    );
  }
  return (
    <section
      className="border-border space-y-1 rounded-lg border p-3"
      aria-label="Follows after interacting"
    >
      <h3 className="font-medium">Follows after interacting</h3>
      <p className="text-text-secondary text-sm" role="status">
        {data?.status === "covered" &&
        data.followed_after !== null &&
        data.eligible !== null
          ? data.eligible === 0
            ? "No qualifying public interactions were recorded."
            : `${count.format(data.followed_after)} of ${countWithUnit(data.eligible, "public participant")} had a follow recorded after interacting.`
          : data && data.status !== "covered"
            ? followStatus[data.status]
            : "Follow sequence evidence is unavailable."}
      </p>
      <p className="text-text-secondary text-xs">
        Uses public replies, reactions, reposts and quotes on this share in the
        first 24 hours. Signed contact-list changes establish the order when
        available. The source of a follow remains unknown.
      </p>
    </section>
  );
}

export function AnalyticsShareTimelinePage({
  data,
  timezone,
  label,
  hours,
  eventId,
  comparison,
  participation,
  quote,
  follow,
}: {
  data: ShareTimelineView | null;
  timezone: string;
  label: string;
  hours: ShareWindow;
  eventId: string | null;
  comparison: string | null;
  participation: QuoteParticipationView;
  quote: string | null;
  follow: string | null;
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
                {hours === 24 && (!item.overlap || follow === item.id) ? (
                  <ShareFollowEvidence
                    event={data.id}
                    share={item.id}
                    selected={follow === item.id}
                    data={data.followSequence}
                  />
                ) : null}
                {item.kind === "quote" ? (
                  <QuoteFollowUp
                    event={data.id}
                    quote={item.id}
                    selected={quote === item.id}
                    data={participation}
                    hours={hours}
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
