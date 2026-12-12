import { ArrowLeft, ArrowRight } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type { EngagementCalendarView } from "./engagement-calendar.server";
import { milestoneMetrics } from "./milestones";

type Day = EngagementCalendarView["days"][number];

const analytics = "/dashboard/analytics";
const formatCount = new Intl.NumberFormat("en");
const formatDate = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const formatFullDate = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});
const inputClass =
  "border-border bg-surface focus-ring block min-h-11 w-full min-w-0 rounded-lg border px-3 text-sm";
const statusLabel = {
  covered: "Indexed coverage confirmed",
  observed: "Indexed observations",
  pending: "Awaiting a count",
  unavailable: "No saved measurement",
};

function dateLabel(date: string) {
  return formatDate.format(new Date(`${date}T00:00:00Z`));
}

function dayLink(data: EngagementCalendarView, day: string) {
  const query = new URLSearchParams({
    view: "engagement",
    from: data.range.from,
    to: data.range.to,
    metric: data.metric,
    day,
  });
  return `${analytics}?${query}#engagement-day`;
}

function periodLink(
  metric: EngagementCalendarView["metric"],
  period: { from: string; to: string }
) {
  return `${analytics}?${new URLSearchParams({ view: "engagement", metric, ...period })}`;
}

function CalendarChart({ data }: { data: EngagementCalendarView }) {
  const { days } = data;
  const max = Math.max(1, ...days.map((day) => day.count ?? 0));
  const recorded = days.filter((day) => day.count !== null);
  const top = recorded.reduce<Day | null>(
    (peak, day) => ((day.count ?? 0) > (peak?.count ?? 0) ? day : peak),
    null
  );
  const sum = recorded.reduce((total, day) => total + (day.count ?? 0), 0);
  const fullyCovered = days.every((day) => day.status === "covered");
  return (
    <section className="border-border bg-surface min-w-0 space-y-4 rounded-xl border p-4 sm:p-5">
      <h2 className="text-h3">Daily {data.metric}</h2>
      {recorded.length ? (
        <p className="text-muted text-sm">
          <strong className="text-h2 text-foreground mr-1 tabular-nums">
            {formatCount.format(sum)}
          </strong>
          {fullyCovered ? " across this period" : " indexed in this period"}
        </p>
      ) : (
        <p className="text-muted text-sm">
          No measurements are available in this period.
        </p>
      )}
      {top ? (
        <AnalyticsLink
          to={dayLink(data, top.date)}
          className="focus-ring text-link inline-flex min-h-11 flex-wrap items-center gap-x-2 text-sm font-medium"
        >
          {dateLabel(top.date)} had {formatCount.format(top.count ?? 0)}, the
          highest indexed day <ArrowRight size={16} aria-hidden />
        </AnalyticsLink>
      ) : null}
      <div aria-hidden="true">
        <div
          className="border-border grid h-36 items-end gap-0.5 border-b sm:h-44 sm:gap-1"
          style={{
            gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
          }}
        >
          {days.map((day) => (
            <div
              key={day.date}
              className={
                day.count === null
                  ? "border-muted/40 border-b-2 border-dashed"
                  : day.status === "observed"
                    ? "bg-brand-strong/55 rounded-t-sm"
                    : "bg-brand-strong rounded-t-sm"
              }
              style={{
                height:
                  day.count === null
                    ? "0"
                    : `max(2px, ${(day.count / max) * 100}%)`,
              }}
            />
          ))}
        </div>
        <div className="text-muted mt-2 flex justify-between text-xs">
          <span>{dateLabel(data.range.from)}</span>
          {data.range.from !== data.range.to ? (
            <span>{dateLabel(data.range.to)}</span>
          ) : null}
        </div>
      </div>
      <p className="text-muted text-xs">
        {fullyCovered
          ? "NostrMash confirms indexed coverage for each day."
          : "Lighter bars show indexed observations. Dashed marks show days with no available count."}
      </p>
      <details>
        <summary className="focus-ring flex min-h-11 cursor-pointer items-center text-sm font-medium">
          View daily counts
        </summary>
        <table className="w-full text-left text-sm tabular-nums">
          <thead className="border-border border-b">
            <tr>
              <th scope="col">Date</th>
              <th scope="col" className="px-2">
                Total
              </th>
              <th scope="col">Coverage</th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {days.map((day) => (
              <tr key={day.date}>
                <th scope="row" className="font-normal">
                  <AnalyticsLink
                    to={dayLink(data, day.date)}
                    className="text-link focus-ring inline-flex min-h-11 items-center"
                  >
                    {dateLabel(day.date)}
                  </AnalyticsLink>
                </th>
                <td className="px-2">
                  {day.count === null ? "—" : formatCount.format(day.count)}
                </td>
                <td>
                  {statusLabel[day.status]}
                  {day.source === "archive" ? " · Saved" : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

function SelectedDay({ data }: { data: EngagementCalendarView }) {
  const { works } = data;
  const day = data.days.find((item) => item.date === data.selected);
  if (!day) return null;
  return (
    <section
      id="engagement-day"
      className="border-border bg-surface min-w-0 scroll-mt-24 space-y-3 rounded-xl border p-4 sm:p-5"
    >
      <h2 className="text-h3">
        {works?.length ? "Content behind" : "Daily total for"}{" "}
        <time dateTime={day.date}>
          {formatFullDate.format(new Date(`${day.date}T00:00:00Z`))}
        </time>
      </h2>
      <Form method="get" className="flex items-end gap-2">
        <input type="hidden" name="view" value="engagement" />
        <input type="hidden" name="from" value={data.range.from} />
        <input type="hidden" name="to" value={data.range.to} />
        <input type="hidden" name="metric" value={data.metric} />
        <label className="text-sm">
          Day
          <select
            name="day"
            className={inputClass}
            defaultValue={day.date}
            key={day.date}
          >
            {data.days.map(({ date }) => (
              <option key={date} value={date}>
                {dateLabel(date)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="outline" className="min-h-11">
          Show day
        </Button>
      </Form>
      <p className="text-muted text-sm">
        {day.count === null
          ? statusLabel[day.status]
          : `${formatCount.format(day.count)} ${data.metric} · ${statusLabel[day.status]}`}
      </p>
      {day.capturedAt ? (
        <p className="text-muted text-xs">
          {day.source === "archive" ? "Saved from NostrMash" : "NostrMash"} ·{" "}
          Checked {day.capturedAt.slice(0, 16).replace("T", " ")} UTC
          {day.correctedAt
            ? ` · Corrected ${day.correctedAt.slice(0, 16).replace("T", " ")} UTC`
            : ""}
        </p>
      ) : null}
      {works?.length ? (
        <>
          <ol className="divide-border divide-y">
            {works.map((work) => {
              const type = work.kind === 30023 ? "Article" : "Note";
              const title = work.excerpt.trim();
              const preview =
                !title || /^https?:\/\/\S+$/.test(title) ? type : title;
              const published = new Date(work.at * 1000).toLocaleDateString(
                "en",
                {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                  timeZone: data.range.timezone,
                }
              );
              return (
                <li
                  className="flex min-w-0 items-center justify-between gap-3 py-2.5"
                  key={work.id}
                >
                  <AnalyticsLink
                    className="text-link focus-ring inline-flex min-h-11 min-w-0 flex-col justify-center text-sm"
                    to={`${analytics}?view=content&event=${work.id}`}
                  >
                    <span className="line-clamp-2 wrap-anywhere">
                      {preview}
                    </span>
                    <span className="text-muted text-xs">
                      Published {published}
                    </span>
                  </AnalyticsLink>
                  <span className="text-sm font-semibold tabular-nums">
                    {formatCount.format(work.count)}
                  </span>
                </li>
              );
            })}
          </ol>
          {day.targets > works.length ? (
            <p className="text-muted text-xs">
              Showing the leading {works.length} of{" "}
              {formatCount.format(day.targets)} notes and articles.
            </p>
          ) : null}
        </>
      ) : day.count === 0 ? (
        <p className="text-muted text-sm">
          No content received this interaction on the selected day.
        </p>
      ) : day.source === "archive" ? (
        <p className="text-muted text-sm">
          This daily total was saved. The contributing notes and articles are
          available while NostrMash retains the underlying events.
        </p>
      ) : null}
    </section>
  );
}

export function AnalyticsEngagementPage({
  data,
}: {
  data: EngagementCalendarView;
}) {
  const { range } = data;
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <AnalyticsLink
        to={analytics}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Weekly review
      </AnalyticsLink>
      <PageHeader
        title="Engagement over time"
        subtitle="See when people interacted with your notes and articles, including work published before this period."
      />
      <Form
        method="get"
        className="grid items-end gap-3 sm:flex sm:flex-wrap"
        key={`${range.from}/${range.to}/${data.metric}`}
      >
        <input type="hidden" name="view" value="engagement" />
        <div className="grid grid-cols-2 gap-3">
          <label className="min-w-0 text-sm">
            From
            <input
              name="from"
              type="date"
              className={inputClass}
              max={data.latest}
              defaultValue={range.from}
              required
            />
          </label>
          <label className="min-w-0 text-sm">
            Through
            <input
              name="to"
              type="date"
              className={inputClass}
              max={data.latest}
              defaultValue={range.to}
              required
            />
          </label>
        </div>
        <label className="text-sm">
          Metric
          <select
            name="metric"
            className={inputClass}
            defaultValue={data.metric}
          >
            {milestoneMetrics.map((metric) => (
              <option key={metric} value={metric}>
                {metric[0]?.toUpperCase()}
                {metric.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" className="min-h-11">
          Apply filters
        </Button>
      </Form>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p className="text-muted text-xs">
          Up to 30 completed days per view · {range.timezone}
        </p>
        <nav aria-label="Engagement periods" className="flex flex-wrap gap-x-4">
          <AnalyticsLink
            to={periodLink(data.metric, data.previous)}
            className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm"
          >
            <ArrowLeft size={14} aria-hidden /> Earlier days
          </AnalyticsLink>
          {data.next ? (
            <AnalyticsLink
              to={periodLink(data.metric, data.next)}
              className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm"
            >
              Later days <ArrowRight size={14} aria-hidden />
            </AnalyticsLink>
          ) : null}
        </nav>
      </div>
      {range.error ? (
        <p role="status" className="text-muted text-sm">
          {range.error}
        </p>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <CalendarChart data={data} />
        <SelectedDay data={data} />
      </div>
      <details className="text-muted space-y-2 text-sm">
        <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center font-medium">
          How this was calculated
        </summary>
        <p>
          Days follow {range.timezone}. NostrMash counts interactions at their
          signed event time. The series includes direct public replies from
          other accounts and indexed reaction and repost events. Zaps and sats
          here cover receipts linked to an individual note or article. Profile
          and address-only receipts are available in Support.
        </p>
        <p>
          SmartFlowSocial saves daily measurements while the source can report
          them. Older dates show the saved figures for the original day
          boundaries.
        </p>
      </details>
    </div>
  );
}
