import { ArrowRight, Repeat2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { useFetcher } from "react-router";

import { Button } from "~/components/ui/button";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type { ContentOpportunity } from "./data/content-opportunities.server";
import type { OpportunityPreference } from "./data/opportunity-preferences.server";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const messages = {
  snoozed: "Suggestion snoozed for seven days.",
  dismissed: "Suggestion dismissed.",
  restored: "Suggestion restored.",
};

export function ContentOpportunities({
  items,
  timezone,
}: {
  items: ContentOpportunity[];
  timezone: string;
}) {
  const fetcher = useFetcher<{ opportunity: OpportunityPreference }>();
  const pending = fetcher.state !== "idle";
  const change = fetcher.data?.opportunity;
  const heading = useRef<HTMLHeadingElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pending || !change) return;
    if (document.activeElement === document.body) {
      (change.undo ? undo.current : heading.current)?.focus();
    }
  }, [pending, change]);
  if (!items.length && !fetcher.data) return null;
  const date = new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    dateStyle: "medium",
  });
  return (
    <section className="space-y-3" aria-labelledby="analytics-opportunities">
      <h2
        className="text-h3"
        id="analytics-opportunities"
        ref={heading}
        tabIndex={-1}
      >
        Content Opportunities
      </h2>
      <div role="status" className="text-text-secondary text-sm">
        {change ? messages[change.status] : null}
        {fetcher.data && !change
          ? "This suggestion could not be updated. Refresh and try again."
          : null}
      </div>
      {change?.undo ? (
        <fetcher.Form method="post" action="/dashboard/analytics">
          <input type="hidden" name="event" value={change.undo.event} />
          <input type="hidden" name="version" value={change.undo.version} />
          <Button
            type="submit"
            name="intent"
            value="restore-opportunity"
            ref={undo}
            variant="outline"
            disabled={pending}
            className="min-h-11"
          >
            Undo
          </Button>
        </fetcher.Form>
      ) : null}
      {items.length > 0 ? (
        <ul className="grid gap-3 md:grid-cols-3">
          {items.map((item) => (
            <li
              key={item.eventId}
              className="border-border bg-surface min-w-0 space-y-2 rounded-xl border p-4"
            >
              <p className="text-brand-text flex items-center gap-1 text-sm font-medium">
                <Repeat2 size={16} aria-hidden /> Ready to revisit
              </p>
              <h3 className="line-clamp-2 font-medium">
                {item.preview.caption || item.preview.label}
              </h3>
              <p className="text-text-secondary text-sm">
                {number.format(item.reposts)} first-day reposts. Similar posts
                typically received {number.format(item.median)} across{" "}
                {number.format(item.peers)} measured posts.
              </p>
              <p className="text-text-secondary text-xs">
                {item.lastUsed
                  ? `Last reused ${date.format(Date.parse(item.lastUsed))}`
                  : `Published ${date.format(Date.parse(item.publishedAt))} · no reuse on record`}
              </p>
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
                to={`/dashboard/analytics?view=content&event=${item.eventId}&compareAge=24&compareMetric=reposts`}
                restoreFocusOnBack={`overview-opportunity-${item.eventId}`}
              >
                Review post <ArrowRight size={14} aria-hidden />
              </AnalyticsLink>
              <fetcher.Form
                method="post"
                action="/dashboard/analytics"
                className="flex flex-wrap gap-1"
              >
                <input type="hidden" name="event" value={item.eventId} />
                <Button
                  type="submit"
                  name="intent"
                  value="snooze-opportunity"
                  variant="ghost"
                  disabled={pending}
                  className="min-h-11"
                >
                  Snooze 7 days
                </Button>
                <Button
                  type="submit"
                  name="intent"
                  value="dismiss-opportunity"
                  variant="ghost"
                  disabled={pending}
                  className="min-h-11"
                >
                  Dismiss
                </Button>
              </fetcher.Form>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
