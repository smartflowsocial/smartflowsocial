import { ArrowLeft, ArrowRight } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import {
  AnalyticsLink,
  AnalyticsPeriodField,
  analyticsPath,
} from "./AnalyticsNavigation";
import type { ContentCohortView } from "./content-cohort.server";
import { milestoneMetrics } from "./milestones";

const input =
  "border-border bg-surface focus-ring block min-h-11 rounded-lg border px-3";
const count = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});

function CohortRange({
  lower,
  median,
  upper,
  subject,
}: {
  lower: number;
  median: number;
  upper: number;
  subject: number | null;
}) {
  const scale = Math.max(upper, subject ?? 0, 1);
  const width = (value: number) => `${(100 * value) / scale}%`;
  return (
    <div className="space-y-2" aria-hidden="true">
      <div className="bg-surface-hover relative h-3 rounded-full">
        <div
          className="bg-primary/25 absolute inset-y-0 rounded-full"
          style={{ left: width(lower), width: width(upper - lower) }}
        />
        <div
          className="border-primary absolute -inset-y-1 border-l-2 border-dashed"
          style={{ left: width(median) }}
        />
      </div>
      {subject === null ? null : (
        <div className="bg-surface-hover h-2 rounded-full">
          <div
            className="bg-primary h-full rounded-full"
            style={{ width: width(subject) }}
          />
        </div>
      )}
    </div>
  );
}

function CohortNotes({ data }: { data: ContentCohortView }) {
  const items = data.cohort?.items;
  if (!items?.length) return null;
  const queue = data.format === "queue";
  return (
    <section className="border-border bg-surface rounded-xl border p-4">
      <h2 className="text-h3">Contributing notes</h2>
      <ul className="divide-border divide-y">
        {items.map((note) => {
          const preview = data.previews[note.id];
          const caption = preview?.caption.trim()
            ? preview.caption
            : preview?.label;
          const linkClass =
            "text-link focus-ring inline-flex min-h-11 min-w-0 items-center gap-2 py-2 text-sm";
          const previewLink = (
            <>
              {preview?.thumbnail ? (
                <img
                  src={preview.thumbnail.url}
                  alt={preview.thumbnail.alt}
                  loading="lazy"
                  className="size-10 shrink-0 rounded-md object-cover"
                />
              ) : null}
              <span className="min-w-0">
                <span className="line-clamp-2 block wrap-anywhere">
                  {preview?.warning
                    ? "Content warning"
                    : (caption ?? `Note ${note.id.slice(0, 8)}`)}
                </span>
                <span className="text-muted block text-xs">
                  {date.format(new Date(note.created_at * 1000))}
                </span>
              </span>
              <ArrowRight className="shrink-0" size={14} aria-hidden />
            </>
          );
          return (
            <li
              className="flex items-center justify-between gap-3"
              key={note.id}
            >
              {queue ? (
                <AnalyticsLink
                  className={linkClass}
                  restoreFocusOnBack={`queue-cohort-note-${note.id}`}
                  to={`${analyticsPath}?${new URLSearchParams({
                    view: "content",
                    event: note.id,
                    compareAge: data.hours,
                    compareMetric: data.metric,
                  })}`}
                >
                  {previewLink}
                </AnalyticsLink>
              ) : (
                <a
                  className={linkClass}
                  href={`https://nostrmash.com/notes/${note.id}`}
                >
                  {previewLink}
                </a>
              )}
              <span className="text-sm tabular-nums">
                {count.format(note.value)}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CohortSummary({
  data,
  cohort,
}: {
  data: ContentCohortView;
  cohort: NonNullable<ContentCohortView["cohort"]>;
}) {
  const queue = data.format === "queue";
  return (
    <section className="border-border bg-surface space-y-3 rounded-xl border p-4">
      <h2 className="text-h3 capitalize">
        {data.metric} at {data.hours} hours
      </h2>
      {cohort.as_of === null ? (
        <p className="text-muted text-sm wrap-anywhere">
          Original notes from <strong>{data.queueName}</strong> published in the
          90 days before this note, measured using NostrMash checkpoints saved
          in SmartFlow.
        </p>
      ) : (
        <p className="text-muted text-sm">
          {data.format === "same"
            ? `Earlier ${cohort.subject_format} notes`
            : "Earlier original notes"}{" "}
          published in the 90 days before this note. NostrMash checked the
          cohort on {date.format(new Date(cohort.as_of))}.
        </p>
      )}
      <dl className="grid gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-muted text-sm">Selected note</dt>
          <dd className="text-h3 tabular-nums">
            {cohort.subject_value === null
              ? data.observed
                ? count.format(data.observed.value)
                : queue
                  ? "No saved measurement"
                  : "Pending"
              : count.format(cohort.subject_value)}
          </dd>
          {data.observed ? (
            <dd className="text-muted text-xs">
              Indexed observations · Coverage unconfirmed
              <span className="block">
                Checked {date.format(new Date(data.observed.capturedAt))}
              </span>
            </dd>
          ) : null}
        </div>
        <div>
          <dt className="text-muted text-sm">Cohort median</dt>
          <dd className="text-h3 tabular-nums">
            {cohort.median === null
              ? "Unavailable"
              : count.format(cohort.median)}
          </dd>
        </div>
        {cohort.lower_quartile !== null && cohort.upper_quartile !== null ? (
          <div>
            <dt className="text-muted text-sm">Middle half</dt>
            <dd className="text-h3 tabular-nums">
              {count.format(cohort.lower_quartile)} to{" "}
              {count.format(cohort.upper_quartile)}
            </dd>
          </div>
        ) : null}
      </dl>
      {cohort.lower_quartile !== null &&
      cohort.median !== null &&
      cohort.upper_quartile !== null ? (
        <CohortRange
          lower={cohort.lower_quartile}
          median={cohort.median}
          upper={cohort.upper_quartile}
          subject={cohort.subject_value}
        />
      ) : null}
      <p className="text-muted text-sm">
        {count.format(cohort.eligible)} with confirmed checkpoints ·{" "}
        {count.format(cohort.excluded_uncovered)}{" "}
        {queue
          ? "without a confirmed saved checkpoint"
          : "excluded for incomplete coverage"}
      </p>
      {data.limited ? (
        <p className="text-muted text-sm">
          This comparison covers the newest 300 eligible queue publications in
          the window.
        </p>
      ) : null}
      {cohort.median === null ? (
        <p className="text-muted text-sm">
          Cohort statistics need at least ten eligible notes.
        </p>
      ) : null}
    </section>
  );
}

export function AnalyticsCohortPage({ data }: { data: ContentCohortView }) {
  const { cohort } = data;
  const queue = data.format === "queue";
  const page = new URLSearchParams({
    view: "cohort",
    event: data.event,
    hours: data.hours,
    metric: data.metric,
    format: data.format,
  });
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <AnalyticsLink
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
        to={`${analyticsPath}?${new URLSearchParams({
          view: "content",
          event: data.event,
          compareAge: data.hours,
          compareMetric: data.metric,
          compareFormat: queue ? "same" : data.format,
        })}`}
      >
        <ArrowLeft size={16} aria-hidden /> Post history
      </AnalyticsLink>
      <PageHeader
        title={queue ? "Queue comparison" : "Comparable notes"}
        subtitle={data.title}
      />
      <Form
        key={`${data.event}/${data.hours}/${data.metric}/${data.format}`}
        method="get"
        action={analyticsPath}
        className="flex flex-wrap items-end gap-3"
      >
        <input type="hidden" name="view" value="cohort" />
        <input type="hidden" name="event" value={data.event} />
        <AnalyticsPeriodField />
        <label className="text-sm">
          Comparison age
          <select className={input} name="hours" defaultValue={data.hours}>
            <option value="1">First hour</option>
            <option value="24">First day</option>
            <option value="168">First week</option>
          </select>
        </label>
        <label className="text-sm">
          Metric
          <select
            className={`${input} capitalize`}
            name="metric"
            defaultValue={data.metric}
          >
            {milestoneMetrics.map((metric) => (
              <option key={metric} value={metric}>
                {metric}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Compare with
          <select className={input} name="format" defaultValue={data.format}>
            <option value="same">Same format</option>
            <option value="all">All original notes</option>
            {data.queueName !== null ? (
              <option value="queue">Same SmartFlow queue</option>
            ) : null}
          </select>
        </label>
        <Button type="submit" className="min-h-11">
          Apply comparison
        </Button>
      </Form>
      {cohort ? (
        <>
          <CohortSummary data={data} cohort={cohort} />
          <CohortNotes data={data} />
          <nav
            aria-label="Cohort evidence pages"
            className="flex flex-wrap gap-4"
          >
            {data.cursor ? (
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
                to={`${analyticsPath}?${page}`}
              >
                First page
              </AnalyticsLink>
            ) : null}
            {cohort.next_cursor ? (
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
                to={`${analyticsPath}?${page}&cursor=${encodeURIComponent(cohort.next_cursor)}`}
              >
                Next notes
              </AnalyticsLink>
            ) : null}
          </nav>
        </>
      ) : (
        <p role="status" className="text-muted text-sm">
          The NostrMash cohort is currently unavailable.
        </p>
      )}
    </div>
  );
}
