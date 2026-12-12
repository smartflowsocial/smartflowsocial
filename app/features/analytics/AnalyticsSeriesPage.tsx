import { ArrowLeft, ArrowRight } from "lucide-react";
import { Form, Link } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import { buildContentPreview } from "./content-preview";
import type { SeriesParticipationView } from "./series-participation.server";

const path = "/dashboard/analytics";
const number = new Intl.NumberFormat();
const field =
  "border-border bg-surface focus-ring block min-h-11 w-full min-w-0 rounded-lg border px-3 text-sm";
const visibility = {
  unavailable: "This week falls outside retained reply history.",
  limited: "This series exceeds the reply limit for this measurement.",
  pending: "NostrMash has yet to confirm replies for this series and week.",
};

function quantity(value: number, singular: string, plural = `${singular}s`) {
  return `${number.format(value)} ${value === 1 ? singular : plural}`;
}

function Participation({ data }: { data: SeriesParticipationView }) {
  const { series, current, lookbackStart } = data;
  if (!series)
    return (
      <p role="status" className="text-muted text-sm">
        NostrMash series measurements are temporarily unavailable.
      </p>
    );
  if (
    series.status === "pending" ||
    series.status === "unavailable" ||
    series.status === "limited"
  ) {
    return (
      <p role="status" className="text-muted text-sm">
        {visibility[series.status]}
      </p>
    );
  }
  if (series.suppressed || series.accounts === null) {
    return (
      <p className="text-muted text-sm">
        Participation is shown once at least five public accounts have replied
        in this series.
      </p>
    );
  }
  if (series.accounts === 0)
    return (
      <p className="text-muted text-sm">
        No public accounts replied to this series during the covered week.
      </p>
    );
  const calendar = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: current.timezone,
  });
  const checked = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: current.timezone,
  });
  const lookback = calendar.formatRange(
    lookbackStart * 1000,
    (current.start - 1) * 1000
  );
  const showsSplit =
    series.returning !== null && series.first_observed !== null;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <section className="border-border bg-surface min-w-0 space-y-4 rounded-xl border p-4 sm:p-5">
        <p className="text-muted text-xs">
          {series.status === "covered"
            ? "Indexed coverage confirmed"
            : "Indexed observations"}
        </p>
        <h2 className="text-h2 wrap-anywhere">
          {series.multiple_notes
            ? `${quantity(series.multiple_notes, "account")} replied to multiple notes`
            : `${quantity(series.accounts, "account")} replied to #${data.topic}`}
        </h2>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted">Accounts that replied</dt>
            <dd className="text-h3 tabular-nums">
              {number.format(series.accounts)}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Notes with replies</dt>
            <dd className="text-h3 tabular-nums">
              {number.format(series.installment_count ?? 0)}
            </dd>
          </div>
        </dl>
        <div className="border-border space-y-3 border-t pt-3">
          <h3 className="font-medium">Participation over time</h3>
          {showsSplit ? (
            <>
              <div
                className="bg-chart-2 flex h-2 overflow-hidden rounded-full"
                aria-hidden="true"
              >
                <div
                  className="bg-brand-strong"
                  style={{
                    width: `${((series.returning ?? 0) / series.accounts) * 100}%`,
                  }}
                />
              </div>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-muted">
                    <span
                      className="bg-brand-strong mr-1 inline-block size-2 rounded-full"
                      aria-hidden
                    />
                    Returning
                  </dt>
                  <dd className="text-h3 tabular-nums">
                    {number.format(series.returning ?? 0)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">
                    <span
                      className="bg-chart-2 mr-1 inline-block size-2 rounded-full"
                      aria-hidden
                    />
                    First observed
                  </dt>
                  <dd className="text-h3 tabular-nums">
                    {number.format(series.first_observed ?? 0)}
                  </dd>
                </div>
              </dl>
            </>
          ) : (
            <p className="text-muted text-sm">
              {series.status === "covered" &&
              series.lookback_status === "covered"
                ? "The groups are too small to show a returning and first-observed breakdown."
                : "Returning and first-observed counts require confirmed coverage in both periods."}
            </p>
          )}
          <p className="text-muted text-xs">Previous 14 days · {lookback}</p>
        </div>
        <details className="text-muted space-y-2 text-sm">
          <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center font-medium">
            How this was calculated
          </summary>
          <p>
            Each public key counts once across direct replies to your original
            notes with this hashtag. Replies are dated by when they arrived. A
            reply can contribute to a note published before this week.
          </p>
          <p>
            Returning accounts also replied during the 14-day lookback. First
            observed means the account appears this week and had no reply in
            that covered lookback. Small groups of one to four are withheld.
          </p>
          <p>
            NostrMash · Checked {checked.format(new Date(series.captured_at))}
          </p>
        </details>
      </section>
      <section className="border-border bg-surface min-w-0 rounded-xl border p-4 sm:p-5">
        <h2 className="text-h3">Contributing conversations</h2>
        <ul className="divide-border divide-y">
          {series.installments.map((item) => {
            const preview = buildContentPreview(1, item.excerpt);
            return (
              <li key={item.id} className="min-w-0 py-2">
                <a
                  className="text-link focus-ring inline-flex min-h-11 w-full min-w-0 items-center justify-between gap-3 text-sm"
                  href={`https://nostrmash.com/notes/${item.id}`}
                >
                  <span className="line-clamp-2 min-w-0 wrap-anywhere">
                    {preview.caption || preview.label}
                  </span>
                  <ArrowRight size={16} className="shrink-0" aria-hidden />
                </a>
                <p className="text-muted text-xs">
                  Published {calendar.format(item.at * 1000)} ·{" "}
                  {quantity(item.replies, "direct reply", "direct replies")}
                </p>
              </li>
            );
          })}
        </ul>
        {(series.installment_count ?? 0) > series.installments.length ? (
          <p className="text-muted mt-2 text-xs">
            Showing the {series.installments.length} notes with the most replies
            during this week.
          </p>
        ) : null}
      </section>
    </div>
  );
}

export function AnalyticsSeriesPage({
  data,
}: {
  data: SeriesParticipationView;
}) {
  const scope = data.previous ? "previous" : "latest";
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <Link
        to={`${path}?view=audience`}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Audience
      </Link>
      <PageHeader
        title="Participation by series"
        subtitle="See which hashtag series bring people into more than one conversation."
      />
      <Form
        method="get"
        className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        key={`${data.topic}/${scope}`}
      >
        <input type="hidden" name="view" value="series" />
        <label className="min-w-0 text-sm">
          Hashtag
          <input
            name="topic"
            className={field}
            defaultValue={data.topic}
            maxLength={65}
            placeholder="Enter a hashtag"
            required
          />
        </label>
        <label className="min-w-0 text-sm">
          Week
          <select className={field} name="week" defaultValue={scope}>
            <option value="latest">Latest completed week</option>
            <option value="previous">Previous week</option>
          </select>
        </label>
        <Button type="submit" className="min-h-11">
          View series
        </Button>
      </Form>
      {data.invalid ? (
        <p role="alert" className="text-muted text-sm">
          Choose a hashtag of up to 64 letters, numbers, underscores, or
          hyphens.
        </p>
      ) : null}
      {data.suggestions.length > 0 ? (
        <nav className="flex flex-wrap gap-2" aria-label="Suggested series">
          {data.suggestions.map((topic) => (
            <Link
              key={topic}
              aria-current={data.topic === topic ? "page" : undefined}
              to={`${path}?${new URLSearchParams({ view: "series", topic, week: scope })}`}
              className="border-border focus-ring aria-[current=page]:bg-brand/15 inline-flex min-h-11 max-w-full items-center rounded-full border px-3 text-sm wrap-anywhere"
            >
              #{topic}
            </Link>
          ))}
        </nav>
      ) : null}
      <p className="text-muted text-sm">
        {data.current.label} · {data.current.timezone}
      </p>
      {data.topic ? <Participation data={data} /> : null}
    </div>
  );
}
