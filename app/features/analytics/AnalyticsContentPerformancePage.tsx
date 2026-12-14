import { ArrowLeft, ArrowRight } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { AnalyticsLink, analyticsPath } from "./AnalyticsNavigation";
import { contentPerformancePatterns } from "./content-performance-patterns";
import type { ContentPerformancePatternsView } from "./data/content-performance-patterns.server";

const descriptions = {
  breakout:
    "First-day interactions above the upper quartile and at least three above the median of comparable earlier posts.",
  "below-usual":
    "First-day interactions below the lower quartile and at least three below the median of comparable earlier posts.",
  evergreen:
    "Activity in at least three of the four covered weeks after the first seven days.",
  resurfacing:
    "An active post received new interactions after seven covered days without any. The dates select when activity returned.",
};
const field =
  "border-border bg-surface focus-ring block min-h-11 max-w-full rounded-lg border px-3";
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function patternValue(
  work: ContentPerformancePatternsView["works"][number],
  pattern: ContentPerformancePatternsView["pattern"]
) {
  if (pattern === "evergreen") return `${work.value} of 4 active weeks`;
  const count = `${number.format(work.value)} ${work.value === 1 ? "interaction" : "interactions"}`;
  return pattern === "resurfacing" ? count : `${count} in the first 24 hours`;
}

export function AnalyticsContentPerformancePage({
  data,
}: {
  data: ContentPerformancePatternsView;
}) {
  const { pattern } = data;
  const date = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: data.timezone,
  });
  const calendar = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-5 px-4 py-6">
      <AnalyticsLink
        to={`${analyticsPath}?view=content`}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Content
      </AnalyticsLink>
      <PageHeader
        title="Content performance patterns"
        subtitle={data.timezone}
      />
      <nav
        className="flex flex-wrap gap-2"
        aria-label="Content performance lenses"
      >
        {Object.entries(contentPerformancePatterns).map(([lens, label]) => (
          <AnalyticsLink
            key={lens}
            to={`${analyticsPath}?${new URLSearchParams({ view: "content-performance", lens, from: data.from, to: data.to })}`}
            aria-current={lens === pattern ? "page" : undefined}
            className={cn(
              "focus-ring inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium",
              lens === pattern
                ? "border-brand-strong bg-surface text-brand-text"
                : "border-border text-text-secondary hover:text-text"
            )}
          >
            {label}
          </AnalyticsLink>
        ))}
      </nav>
      <p className="text-text-secondary max-w-3xl text-sm">
        {descriptions[pattern]}
      </p>
      <Form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="view" value="content-performance" />
        <input type="hidden" name="lens" value={pattern} />
        <label className="min-w-0 text-sm">
          {pattern === "resurfacing" ? "Activity from" : "Published from"}
          <input
            className={field}
            type="date"
            name="from"
            defaultValue={data.from}
            key={data.from}
            required
          />
        </label>
        <label className="min-w-0 text-sm">
          Through
          <input
            className={field}
            type="date"
            name="to"
            defaultValue={data.to}
            key={data.to}
            required
          />
        </label>
        <Button type="submit" variant="outline" className="min-h-11">
          Apply dates
        </Button>
      </Form>
      {data.error || data.sampled ? (
        <p role="status" className="text-text-secondary text-sm">
          {data.error ??
            "This range contains more than 300 saved records. Narrow the dates to compare a smaller set."}
        </p>
      ) : null}
      {data.works.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.works.map((work) => {
            const preview = work.preview;
            const caption = preview?.caption ?? "";
            const label = preview?.warning
              ? "Content warning"
              : caption.length > 0
                ? caption
                : (preview?.label ?? "Saved post");
            const evidence = new URLSearchParams({
              view: "content",
              event: work.eventId,
              compareAge: "24",
            });
            if (work.evidenceFrom) {
              evidence.set("from", work.evidenceFrom);
              evidence.set("to", work.lastDay);
            }
            return (
              <li
                key={work.eventId}
                className="border-border bg-surface min-w-0 space-y-2 rounded-xl border p-4"
              >
                <p className="text-text-secondary text-xs">
                  Published {date.format(Date.parse(work.publishedAt))}
                  {work.format ? ` · ${work.format}` : ""}
                </p>
                <h2 className="line-clamp-2 font-medium wrap-anywhere">
                  {label}
                </h2>
                <p className="text-h3 tabular-nums">
                  {patternValue(work, pattern)}
                </p>
                {work.median !== null &&
                work.quartile !== null &&
                work.peers !== null ? (
                  <p className="text-text-secondary text-sm">
                    Median {number.format(work.median)} ·{" "}
                    {pattern === "breakout" ? "upper" : "lower"} quartile{" "}
                    {number.format(work.quartile)} · {number.format(work.peers)}{" "}
                    earlier posts in this format.
                  </p>
                ) : work.lastDay ? (
                  <p className="text-text-secondary text-sm">
                    {pattern === "evergreen"
                      ? "Four covered weeks through"
                      : "Returned on"}{" "}
                    {calendar.format(Date.parse(work.lastDay))}.
                  </p>
                ) : null}
                <AnalyticsLink
                  to={`${analyticsPath}?${evidence}`}
                  restoreFocusOnBack={`content-performance-${work.eventId}`}
                  className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
                >
                  Review evidence <ArrowRight size={14} aria-hidden />
                </AnalyticsLink>
              </li>
            );
          })}
        </ul>
      ) : !data.error ? (
        <p className="border-border bg-surface text-text-secondary rounded-xl border p-4 text-sm">
          No posts qualified in the saved measurements for these dates.{" "}
          {pattern === "breakout" || pattern === "below-usual"
            ? "A comparison needs at least ten covered earlier posts in the same format."
            : "Incomplete or mismatched relay coverage cannot establish a quiet or active week."}
        </p>
      ) : null}
      <p className="text-text-secondary text-xs">
        Uses saved reactions, direct replies and native reposts. At most 300
        recent records are checked in the selected range.
      </p>
    </div>
  );
}
