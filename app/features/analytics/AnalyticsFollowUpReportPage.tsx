import { ArrowLeft } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import { AnalyticsLink, analyticsPath } from "./AnalyticsNavigation";
import type { FollowUpReport } from "./data/follow-up-report.server";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const signed = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});
const dateField =
  "border-border bg-surface focus-ring block min-h-11 max-w-full rounded-lg border px-3";

export function AnalyticsFollowUpReportPage({
  data,
}: {
  data: FollowUpReport;
}) {
  const { totals, opportunities } = data;
  const date = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: data.timezone,
  });
  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-5 px-4 py-6">
      <AnalyticsLink
        to={`${analyticsPath}?view=history`}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> History
      </AnalyticsLink>
      <PageHeader
        title="Follow-up and reuse outcomes"
        subtitle={`Recommendation and draft activity · ${data.timezone}`}
      />
      <Form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="view" value="outcomes" />
        <label className="min-w-0 text-sm">
          From
          <input
            className={dateField}
            type="date"
            name="from"
            defaultValue={data.from}
            required
          />
        </label>
        <label className="min-w-0 text-sm">
          Through
          <input
            className={dateField}
            type="date"
            name="to"
            defaultValue={data.to}
            required
          />
        </label>
        <Button type="submit" variant="outline" className="min-h-11">
          Apply dates
        </Button>
      </Form>
      {data.error || data.limited ? (
        <p role="status" className="text-text-secondary text-sm">
          {data.error ??
            "Showing the latest 1,000 drafts in this range. Narrow the dates for complete totals."}
        </p>
      ) : null}
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          ["Drafts started", totals.started],
          ["Scheduled", totals.scheduled],
          ["Published", totals.published],
          ["Covered at chosen age", totals.covered],
          ["Comparable to source", totals.comparable],
        ].map(([label, total]) => (
          <div
            className="border-border bg-surface rounded-xl border p-4"
            key={label}
          >
            <dt className="text-text-secondary text-sm">{label}</dt>
            <dd className="text-h2 tabular-nums">
              {number.format(Number(total))}
            </dd>
          </div>
        ))}
      </dl>
      <section className="space-y-3" aria-labelledby="opportunity-outcomes">
        <h2 id="opportunity-outcomes" className="text-h3">
          Recommendation outcomes
        </h2>
        <p className="text-text-secondary text-sm">
          Counts one eligible content idea per source each week. Views are
          recorded when a card appears on screen. Linked drafts can reach later
          steps after the selected dates.
        </p>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-7">
          {(
            [
              ["Eligible", opportunities.eligible],
              ["Viewed", opportunities.viewed],
              ["Post opened", opportunities.opened],
              ["Draft started", opportunities.started],
              ["Scheduled", opportunities.scheduled],
              ["Published", opportunities.published],
              ["Covered", opportunities.covered],
            ] as const
          ).map(([label, total]) => (
            <div
              className="border-border bg-surface rounded-xl border p-4"
              key={label}
            >
              <dt className="text-text-secondary text-sm">{label}</dt>
              <dd className="text-h3 tabular-nums">{number.format(total)}</dd>
            </div>
          ))}
        </dl>
        {opportunities.eligible === 0 ? (
          <p className="text-text-secondary text-sm">
            No eligible recommendations were recorded for these dates.
          </p>
        ) : null}
      </section>
      {data.comparisons.length ? (
        <section className="space-y-3" aria-labelledby="follow-up-comparisons">
          <h2 id="follow-up-comparisons" className="text-h3">
            Performance against the source
          </h2>
          <p className="text-text-secondary text-sm">
            Comparisons use the same format, metric and age with coverage for
            both posts.
          </p>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.comparisons.map((row) => (
              <li
                key={`${row.metric}/${row.hours}`}
                className="border-border bg-surface rounded-xl border p-4 text-sm"
              >
                <h3 className="font-medium capitalize">
                  {row.metric} after {row.hours}h
                </h3>
                <p>
                  {number.format(row.sample)} comparable ·{" "}
                  {number.format(row.higher)} higher ·{" "}
                  {number.format(row.lower)} lower
                </p>
                <p className="text-text-secondary">
                  {row.median === null
                    ? "At least five comparisons are needed for a median."
                    : `Median difference ${signed.format(row.median)} per post`}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="space-y-3" aria-labelledby="follow-up-items">
        <h2 id="follow-up-items" className="text-h3">
          Recent drafts and outcomes
        </h2>
        {data.items.length ? (
          <ul className="border-border divide-border divide-y rounded-xl border">
            {data.items.map((row) => (
              <li key={row.id} className="space-y-2 p-4">
                <p className="font-medium">
                  {row.reused ? "Reused note" : "Follow-up"} ·{" "}
                  <time dateTime={row.createdAt.toISOString()}>
                    {date.format(row.createdAt)}
                  </time>
                </p>
                <p className="text-text-secondary text-sm">
                  {row.published
                    ? row.result === null
                      ? "Published · Awaiting saved measurement"
                      : `${number.format(row.result)} ${row.goalMetric} at ${row.goalHours}h · ${row.covered ? "Covered" : "Coverage unconfirmed"}`
                    : row.scheduled
                      ? "Scheduled at least once · Awaiting publication"
                      : "Draft started"}
                  {row.sourceResult !== null && row.result !== null
                    ? ` · ${signed.format(row.result - row.sourceResult)} against the source`
                    : ""}
                </p>
                <div className="flex flex-wrap gap-x-4">
                  <AnalyticsLink
                    to={`${analyticsPath}?view=content&event=${encodeURIComponent(row.sourceEventId)}`}
                    className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
                  >
                    View source
                  </AnalyticsLink>
                  {row.published && row.eventId ? (
                    <AnalyticsLink
                      to={`${analyticsPath}?view=content&event=${encodeURIComponent(row.eventId)}`}
                      className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
                    >
                      View published post
                    </AnalyticsLink>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-text-secondary text-sm">
            No Analytics follow-up or reuse drafts were recorded in these dates
            for this profile.
          </p>
        )}
      </section>
    </div>
  );
}
