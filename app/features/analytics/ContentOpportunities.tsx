import { ArrowRight, Repeat2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { useFetcher } from "react-router";

import { Button } from "~/components/ui/button";

import { analyticsPath, AnalyticsLink } from "./AnalyticsNavigation";
import type { ContentOpportunity } from "./data/content-opportunities.server";
import type { OpportunityPreference } from "./data/opportunity-preferences.server";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const messages = {
  snoozed: "Suggestion snoozed for seven days.",
  dismissed: "Suggestion dismissed.",
  restored: "Suggestion restored.",
};

async function reportOpportunity(
  id: string,
  intent: "opportunity-viewed" | "opportunity-opened"
) {
  try {
    await fetch(analyticsPath, {
      method: "POST",
      body: new URLSearchParams({ intent, opportunity: id }),
      keepalive: true,
    });
  } catch {
    // A missed observation must not interrupt the creator's workflow.
  }
}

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
  const cards = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = cards.current;
    if (!list || typeof IntersectionObserver === "undefined") return;
    const elements = list.querySelectorAll<HTMLElement>("[data-opportunity]");
    const observer = new IntersectionObserver(
      (entries) => {
        if (document.visibilityState !== "visible") return;
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.5) continue;
          const id = (entry.target as HTMLElement).dataset["opportunity"];
          if (!id) continue;
          observer.unobserve(entry.target);
          void reportOpportunity(id, "opportunity-viewed");
        }
      },
      { threshold: 0.5 }
    );
    const observe = () => {
      observer.disconnect();
      if (document.visibilityState === "visible") {
        elements.forEach((element) => observer.observe(element));
      }
    };
    observe();
    document.addEventListener("visibilitychange", observe);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", observe);
    };
  }, [items]);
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
        <ul ref={cards} className="grid gap-3 md:grid-cols-3">
          {items.map((item) => (
            <li
              key={item.eventId}
              data-opportunity={item.observation ?? undefined}
              className="border-border bg-surface min-w-0 space-y-2 rounded-xl border p-4"
            >
              <p className="text-brand-text flex items-center gap-1 text-sm font-medium">
                <Repeat2 size={16} aria-hidden />
                {item.season
                  ? "This time last year"
                  : item.needsReview
                    ? "Review saved post"
                    : "Ready to revisit"}
              </p>
              <h3 className="line-clamp-2 font-medium">
                {item.preview.caption || item.preview.label}
              </h3>
              <p className="text-text-secondary text-sm">
                {number.format(item.reposts)} first-day reposts. Similar posts
                typically received {number.format(item.median)} across{" "}
                {number.format(item.peers)} measured posts.
              </p>
              {item.season ? (
                <p className="text-text-secondary text-xs">
                  Prior-year window{" "}
                  {date.formatRange(
                    Date.parse(item.season.start),
                    Date.parse(item.season.end) - 1
                  )}
                  . Review whether the topic still fits.
                </p>
              ) : null}
              <p className="text-text-secondary text-xs">
                {item.lastUsed
                  ? `Last reused ${date.format(Date.parse(item.lastUsed))}`
                  : `Published ${date.format(Date.parse(item.publishedAt))} · no reuse on record`}
              </p>
              {item.needsReview ? (
                <p className="text-text-secondary text-xs">
                  Public preview unavailable. Check current visibility and media
                  before reusing.
                </p>
              ) : null}
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
                to={`${analyticsPath}?view=content&event=${item.eventId}&compareAge=24&compareMetric=reposts${item.observation ? `&opportunity=${item.observation}` : ""}`}
                onClick={() => {
                  if (item.observation) {
                    void reportOpportunity(
                      item.observation,
                      "opportunity-opened"
                    );
                  }
                }}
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
