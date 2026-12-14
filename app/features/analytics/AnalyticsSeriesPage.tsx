import { ArrowLeft, ArrowRight } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import { AnalyticsLink, AnalyticsPeriodField } from "./AnalyticsNavigation";
import { buildContentPreview } from "./content-preview";
import type { SeriesParticipationView } from "./series-participation.server";

const path = "/dashboard/analytics";
const number = new Intl.NumberFormat("en");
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

const acrossStatus = {
  unavailable: "This comparison falls outside retained reply history.",
  unconfirmed: "Both periods need confirmed reply coverage.",
  limited: "A series reached the reply limit for this measurement.",
  suppressed: "A group is too small to display.",
  split_withheld: "A small group prevents showing the returning split.",
};

function AcrossSeries({ data }: { data: SeriesParticipationView }) {
  const { across, priorInput } = data;
  if (!priorInput || data.invalidPrior) return null;
  const message = !across
    ? "Across-series measurements are unavailable."
    : across.status === "covered"
      ? null
      : acrossStatus[across.status];
  return (
    <section
      className="border-border bg-surface space-y-3 rounded-xl border p-4"
      aria-labelledby="across-series"
    >
      <h2 className="text-h3" id="across-series">
        Returning across series
      </h2>
      <p className="text-text-secondary text-sm wrap-anywhere">
        #{priorInput} in the previous 14 days · {data.lookbackLabel} · #
        {data.topic} in the selected week
      </p>
      {across && across.accounts !== null && across.prior_accounts !== null ? (
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted">Earlier repliers</dt>
            <dd className="text-h3 tabular-nums">
              {number.format(across.prior_accounts)}
            </dd>
          </div>
          <div>
            <dt className="text-muted">This week’s repliers</dt>
            <dd className="text-h3 tabular-nums">
              {number.format(across.accounts)}
            </dd>
          </div>
          {across.returning !== null ? (
            <div>
              <dt className="text-muted">Replied to both series</dt>
              <dd className="text-h3 tabular-nums">
                {number.format(across.returning)}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {message ? (
        <p role="status" className="text-text-secondary text-sm">
          {message}
        </p>
      ) : null}
      <p className="text-text-secondary text-xs">
        Counts distinct public accounts that replied directly. A note
        contributes when it has exactly one of the two hashtags.
      </p>
    </section>
  );
}

function Participation({ data }: { data: SeriesParticipationView }) {
  const { series } = data;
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
          <p className="text-muted text-xs">
            Previous 14 days · {data.lookbackLabel}
          </p>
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
          <p>NostrMash · Checked {data.checkedLabel}</p>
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
                  Published {data.publishedLabels[item.id]} ·{" "}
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
      <AnalyticsLink
        to={`${path}?view=audience`}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Audience
      </AnalyticsLink>
      <PageHeader
        title="Participation by series"
        subtitle="See which hashtag series bring people into more than one conversation."
      />
      <Form
        method="get"
        className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto]"
        key={`${data.topic}/${scope}/${data.priorInput}`}
      >
        <input type="hidden" name="view" value="series" />
        <AnalyticsPeriodField />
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
          Earlier hashtag to compare
          <input
            name="prior_topic"
            className={field}
            defaultValue={data.priorInput}
            maxLength={65}
            placeholder="Optional hashtag"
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
      {data.invalidPrior ? (
        <p role="alert" className="text-muted text-sm">
          Choose a different valid hashtag for the earlier period.
        </p>
      ) : null}
      {data.suggestions.length > 0 ? (
        <nav className="flex flex-wrap gap-2" aria-label="Suggested series">
          {data.suggestions.map((topic) => (
            <AnalyticsLink
              key={topic}
              aria-current={data.topic === topic ? "page" : undefined}
              to={`${path}?${new URLSearchParams({ view: "series", topic, week: scope })}`}
              className="border-border focus-ring aria-[current=page]:bg-brand/15 inline-flex min-h-11 max-w-full items-center rounded-full border px-3 text-sm wrap-anywhere"
            >
              #{topic}
            </AnalyticsLink>
          ))}
        </nav>
      ) : null}
      <p className="text-muted text-sm">
        {data.current.label} · {data.current.timezone}
      </p>
      {data.topic ? <Participation data={data} /> : null}
      <AcrossSeries data={data} />
    </div>
  );
}
