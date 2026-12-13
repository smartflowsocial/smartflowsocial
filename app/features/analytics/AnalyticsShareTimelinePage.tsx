import { Quote, Repeat2 } from "lucide-react";

import { PageHeader } from "~/components/layout/PageHeader";
import { formatNpubShort } from "~/lib/nostr-conversion";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type { ShareTimelineView } from "./share-timeline.server";

const count = new Intl.NumberFormat();

export function AnalyticsShareTimelinePage({
  data,
  timezone,
  label,
}: {
  data: ShareTimelineView | null;
  timezone: string;
  label: string;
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
        Recorded public shares and activity in the following 24 hours. Follow
        gains are account-wide observations with unknown referral sources.
      </p>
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
              item.replies && `${count.format(item.replies)} replies`,
              item.reactions && `${count.format(item.reactions)} reactions`,
              item.reposts && `${count.format(item.reposts)} reposts`,
              item.zaps && `${count.format(item.zaps)} zaps`,
            ].filter(Boolean);
            return (
              <li
                key={item.id}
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
                        : `${count.format(item.interactions)} interactions from ${count.format(item.accounts ?? 0)} accounts recorded`}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary text-sm">
                      Later across the account
                    </dt>
                    <dd className="text-sm">
                      {item.followers === null
                        ? "Unavailable"
                        : `${count.format(item.followers)} follow gains recorded`}
                    </dd>
                  </div>
                </dl>
                {item.overlap || !item.full_window ? (
                  <p className="text-text-secondary text-xs">
                    {item.overlap
                      ? "Another share overlaps this window."
                      : "The full comparison window is unavailable."}
                  </p>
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
