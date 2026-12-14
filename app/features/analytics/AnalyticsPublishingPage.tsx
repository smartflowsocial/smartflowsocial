import { ArrowLeft } from "lucide-react";
import { Form, Link } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import { AnalyticsLink, analyticsPath } from "./AnalyticsNavigation";
import type { PublishingAnalyticsView } from "./publishing-analytics.server";
import { PublishingDelivery } from "./PublishingDelivery";
import { QueuePerformance } from "./QueuePerformance";
import { relayOutcomeNames, relayReportUrl } from "./relay-report";

const formatter = new Intl.NumberFormat();

export function AnalyticsPublishingPage({
  data,
}: {
  data: PublishingAnalyticsView;
}) {
  const date = new Intl.DateTimeFormat(undefined, {
    timeZone: data.timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <AnalyticsLink
        to="/dashboard/analytics"
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Weekly review
      </AnalyticsLink>
      <PageHeader
        title="Publishing & distribution"
        subtitle={`SmartFlow publish records · ${data.timezone}`}
      />
      <div className="flex flex-wrap gap-x-4">
        <AnalyticsLink
          to={`${analyticsPath}?view=publishing-history`}
          restoreFocusOnBack="publishing-saved-queue-history"
          className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
        >
          Browse saved queue history
        </AnalyticsLink>
        <AnalyticsLink
          to={`${analyticsPath}?view=experiments`}
          restoreFocusOnBack="publishing-experiments"
          className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
        >
          Publishing experiments
        </AnalyticsLink>
      </div>
      <Form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="view" value="publishing" />
        <label className="text-sm">
          From
          <input
            className="border-border bg-surface focus-ring block min-h-11 rounded-lg border px-3"
            name="from"
            type="date"
            defaultValue={data.from}
            required
          />
        </label>
        <label className="text-sm">
          Through
          <input
            className="border-border bg-surface focus-ring block min-h-11 rounded-lg border px-3"
            name="to"
            type="date"
            defaultValue={data.to}
            required
          />
        </label>
        <Button type="submit" className="min-h-11">
          Apply dates
        </Button>
      </Form>
      {data.error ? (
        <p role="status" className="text-muted text-sm">
          {data.error} Showing the last completed week.
        </p>
      ) : null}
      <dl className="grid gap-3 sm:grid-cols-3">
        {[
          ["Scheduled in this period", data.scheduled],
          ["Published in this period", data.notes + data.articles],
          ["Scheduled items now failed", data.failed],
        ].map(([label, count]) => (
          <div
            className="border-border bg-surface rounded-xl border p-4"
            key={label}
          >
            <dt className="text-muted text-sm">{label}</dt>
            <dd className="text-h2 tabular-nums">
              {formatter.format(Number(count))}
            </dd>
          </div>
        ))}
      </dl>
      <QueuePerformance rows={data.queuePerformance} timezone={data.timezone} />
      <PublishingDelivery data={data} />
      {data.failures.length ? (
        <section>
          <h2 className="text-h3">Failed scheduled items</h2>
          <ul className="divide-border divide-y">
            {data.failures.map((item) => (
              <li className="py-2" key={`${item.kind}:${item.id}`}>
                <Link
                  className="text-link focus-ring inline-flex min-h-11 items-center gap-2 font-medium wrap-anywhere"
                  to={item.href}
                >
                  {item.name?.trim()
                    ? item.name
                    : item.kind === "article"
                      ? "Untitled article"
                      : "Untitled post"}
                </Link>
                {item.scheduledAt ? (
                  <time
                    className="text-muted block text-sm"
                    dateTime={item.scheduledAt}
                  >
                    {date.format(new Date(item.scheduledAt))}
                  </time>
                ) : null}
              </li>
            ))}
          </ul>
          <AnalyticsLink
            className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
            to="/dashboard/scheduled"
          >
            Open scheduled posts
          </AnalyticsLink>
        </section>
      ) : null}
      <section className="space-y-2" id="publishing-relays">
        <h2 className="text-h3">Relay responses during this period</h2>
        <p className="text-muted text-sm">
          Each row counts saved responses by relay and outcome across publish
          attempts. Open a count to inspect the attempts and check their public
          sightings.
        </p>
        {data.relays.length ? (
          <div className="border-border overflow-auto rounded-lg border">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-hover">
                <tr>
                  <th className="p-3" scope="col">
                    Relay
                  </th>
                  <th className="p-3" scope="col">
                    Outcome
                  </th>
                  <th className="p-3 text-right" scope="col">
                    Attempts
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.relays.map((row) => (
                  <tr className="border-border border-t" key={row.id}>
                    <td className="p-3 wrap-anywhere">{row.relay}</td>
                    <td className="p-3">{relayOutcomeNames[row.status]}</td>
                    <td className="p-3 text-right tabular-nums">
                      <AnalyticsLink
                        className="text-link focus-ring inline-flex min-h-11 min-w-11 items-center justify-end text-right"
                        aria-label={`Inspect ${relayOutcomeNames[row.status].toLowerCase()} attempts for ${row.relay}`}
                        restoreFocusOnBack={`publishing-relay-${row.id}`}
                        to={relayReportUrl({
                          from: data.from,
                          to: data.to,
                          relay: row.id,
                          outcome: row.status,
                        })}
                      >
                        {formatter.format(row.count)}
                      </AnalyticsLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-muted text-sm">
            No relay responses were recorded in these dates.
          </p>
        )}
      </section>
    </div>
  );
}
