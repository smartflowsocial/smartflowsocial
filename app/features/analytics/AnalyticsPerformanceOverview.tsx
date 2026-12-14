import { ArrowRight, BarChart3, Radio } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Form, useSearchParams } from "react-router";

import { cn } from "~/lib/utils";

import { AnalyticsLink } from "./AnalyticsNavigation";
import { buildContentPreview } from "./content-preview";
import {
  overviewMetricNames as names,
  selectOverviewFinding,
  type OverviewMetric as Metric,
} from "./overview-finding";
import { PerformanceWorkComparison } from "./PerformanceWorkComparison";
import {
  performanceMetrics,
  performanceValue,
  type PerformanceMetric,
} from "./weekly-performance";
import type { WeeklyPerformanceView } from "./weekly-performance.server";
import type { Focus, ReviewWindow } from "./weekly-review";

type Value = number | null;
const number = new Intl.NumberFormat();
const show = (value: Value) => (value === null ? "—" : number.format(value));
const metricOptions = Object.keys(names) as Metric[];
const chartScopeFields = ["period", "review", "lookback", "from", "to"];
const subscribeToHydration = () => () => {};

function isPerformanceMetric(metric: Metric): metric is PerformanceMetric {
  return metric !== "sats";
}

const singularMetric: Record<Metric, string> = {
  posts: "post",
  interactions: "interaction",
  reactions: "reaction",
  replies: "direct reply",
  reposts: "repost",
  sats: "sat",
};

function showMetric(value: Value, metric: Metric) {
  return `${show(value)} ${value === 1 ? singularMetric[metric] : names[metric].toLowerCase()}`;
}

function metricDescription(metric: Metric) {
  if (metric === "posts")
    return "Original notes and quote notes published during the week. Articles are counted separately in Content.";
  if (metric === "interactions")
    return "Reactions, direct replies and native reposts received during the week, including on earlier work.";
  if (metric === "sats")
    return "Sats in indexed receipts during the week, including support sent to your profile.";
  return `${names[metric]} received during the week, including on earlier work.`;
}

export function AnalyticsPerformanceOverview({
  data,
  paid,
  window,
  support,
  replies,
  repeatAccounts,
  goal = "highlights",
}: {
  data: WeeklyPerformanceView;
  paid: boolean;
  window: ReviewWindow;
  support: {
    sats: Value;
    receipts: Value;
    days?: Value[] | null;
    covered: boolean;
  };
  replies: { value: Value; days?: Value[] | null; covered: boolean };
  repeatAccounts?: { active: number; regular: number | null } | null;
  goal?: Focus;
}) {
  const [search] = useSearchParams();
  const [picked, setPicked] = useState<Metric | null>(null);
  const [selected, setSelected] = useState<number | null>();
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false
  );
  const openedDay = window.days.findIndex(
    (day) => String(day.startsAt) === search.get("chartDay")
  );
  const totals = data
    ? (Object.fromEntries(
        performanceMetrics.map((metric) => [
          metric,
          performanceValue(data.days, metric),
        ])
      ) as Record<PerformanceMetric, ReturnType<typeof performanceValue>>)
    : null;
  const metrics = {
    posts: totals?.posts.value ?? null,
    interactions: totals?.interactions.value ?? null,
    reactions: totals?.reactions.value ?? null,
    replies: totals ? totals.replies.value : replies.value,
    reposts: totals?.reposts.value ?? null,
    sats: support.sats,
  };
  const finding = selectOverviewFinding({
    data,
    window,
    goal,
    replies,
    support,
    repeatAccounts,
    paid,
  });
  const metric =
    picked ??
    metricOptions.find((option) => option === search.get("chartMetric")) ??
    finding?.metric ??
    (goal === "support" && support.sats !== null ? "sats" : null) ??
    (goal === "conversations" && metrics.replies !== null ? "replies" : null) ??
    (goal === "distribution" && metrics.reposts !== null ? "reposts" : null) ??
    performanceMetrics.find(
      (key) => key !== "posts" && metrics[key] !== null
    ) ??
    (metrics.sats !== null ? "sats" : "interactions");
  const values =
    metric === "sats"
      ? support.days?.map((value) =>
          support.covered || value !== 0 ? value : null
        )
      : metric === "replies" && !data
        ? replies.days?.map((value) =>
            replies.covered || value !== 0 ? value : null
          )
        : data?.days.map((day) => day[metric]);
  const previous =
    data?.previous && isPerformanceMetric(metric)
      ? data.previous.map((day) => day[metric])
      : null;
  const peak = Math.max(0, ...(values ?? []).map((value) => value ?? 0));
  const max = Math.max(peak, ...(previous ?? []).map((value) => value ?? 0), 1);
  const currentDay =
    (selected === undefined && openedDay >= 0 ? openedDay : selected) ??
    values?.indexOf(peak) ??
    -1;
  const today = window.days[currentDay];
  const displayedMetric =
    paid && metric !== "posts" && metric !== "sats" ? metric : "interactions";
  const leaders =
    data?.leaders
      .filter((work) => work.metric === displayedMetric)
      .slice(0, paid ? 3 : 1) ?? [];
  const date = new Intl.DateTimeFormat("en", {
    timeZone: window.timezone,
    month: "short",
    day: "numeric",
  });
  const covered =
    metric === "sats"
      ? support.covered
      : metric === "replies" && !data
        ? replies.covered
        : totals?.[metric]?.covered === true;
  const availableDays = values?.filter((value) => value !== null).length ?? 0;
  const quietWeek =
    totals?.interactions.covered === true &&
    metrics.interactions === 0 &&
    support.covered &&
    metrics.sats === 0;
  const hasRecordedEngagement =
    (metrics.interactions ?? 0) + (metrics.replies ?? 0) + (metrics.sats ?? 0) >
    0;
  const displayRank =
    data?.days.every((day) => day.coverage === "covered") ?? false;

  return (
    <div className="@container space-y-5">
      <dl className="border-border bg-surface grid grid-cols-2 overflow-hidden rounded-2xl border @min-[46rem]:grid-cols-4">
        <MetricTile
          label={names.posts}
          value={metrics.posts}
          observed={totals?.posts.covered === false}
        />
        <MetricTile
          label={names.interactions}
          value={metrics.interactions}
          observed={totals?.interactions.covered === false}
        >
          <span>{show(metrics.reactions)} reactions</span>
          <span>{show(metrics.replies)} replies</span>
        </MetricTile>
        <MetricTile
          label={names.reposts}
          value={metrics.reposts}
          observed={totals?.reposts.covered === false}
        />
        <MetricTile
          label={names.sats}
          value={metrics.sats}
          observed={!support.covered}
        >
          <span>{show(support.receipts)} zap receipts</span>
        </MetricTile>
      </dl>
      <div className="grid gap-4 @min-[50rem]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section className="border-brand/20 bg-brand/8 flex flex-col gap-3 rounded-2xl border p-5 sm:p-6">
          <p className="text-brand-text flex items-center gap-2 text-sm font-medium">
            <Radio size={16} aria-hidden /> Weekly highlight
          </p>
          <h2 className="text-h2 leading-tight">
            {finding?.title ??
              (quietWeek
                ? "A quiet week"
                : hasRecordedEngagement
                  ? "Weekly results"
                  : "Collecting this week’s results")}
          </h2>
          <p className="text-text-secondary text-sm">
            {finding?.detail ??
              (quietWeek
                ? "The measured week recorded zero interactions."
                : hasRecordedEngagement
                  ? "Use the chart to see which days have recorded values."
                  : "Measurements appear as NostrMash indexes and verifies the selected window.")}
          </p>
          {finding?.action ? (
            <AnalyticsLink
              className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
              to={finding.action.to}
              restoreFocusOnBack="overview-lead-finding"
            >
              {finding.action.label} <ArrowRight size={14} aria-hidden />
            </AnalyticsLink>
          ) : finding ? (
            <a
              href="#analytics-engagement-heading"
              className="text-link focus-ring inline-flex min-h-11 w-fit items-center gap-2 text-sm font-medium"
              onClick={() => {
                setPicked(finding.metric);
                setSelected(null);
              }}
            >
              Explore the daily breakdown <ArrowRight size={14} aria-hidden />
            </a>
          ) : null}
        </section>
        <section
          className="border-border bg-surface min-w-0 space-y-3 rounded-2xl border p-4 sm:p-5"
          aria-labelledby="analytics-engagement-heading"
        >
          <Form
            method="get"
            action="/dashboard/analytics#analytics-engagement-heading"
            className="space-y-3"
            preventScrollReset
          >
            {chartScopeFields.map((name) => {
              const value = search.get(name);
              return value === null ? null : (
                <input key={name} type="hidden" name={name} value={value} />
              );
            })}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="analytics-engagement-heading" className="text-h3">
                Engagement over time
              </h2>
              <label>
                <span className="sr-only">Engagement metric</span>
                <select
                  className="border-border bg-surface focus-ring min-h-11 max-w-full rounded-lg border px-2 text-sm"
                  name="chartMetric"
                  value={metric}
                  onChange={(event) => {
                    const next = metricOptions.find(
                      (option) => option === event.target.value
                    );
                    if (next) setPicked(next);
                    setSelected(null);
                  }}
                >
                  {metricOptions.map((key) => (
                    <option key={key} value={key}>
                      {names[key]}
                    </option>
                  ))}
                </select>
              </label>
              {!hydrated ? (
                <button
                  className="border-border focus-ring min-h-11 rounded-lg border px-3 text-sm"
                  type="submit"
                >
                  Apply metric
                </button>
              ) : null}
            </div>
            <p className="text-text-secondary text-xs">
              {metricDescription(metric)}
            </p>
            <div className="grid grid-cols-7 gap-1">
              {window.days.map((day, i) => {
                const count = values?.[i] ?? null;
                const last = previous?.[i] ?? null;
                const active = i === currentDay;
                return (
                  <button
                    key={day.startsAt}
                    type="submit"
                    name="chartDay"
                    value={day.startsAt}
                    aria-pressed={active}
                    className={cn(
                      "focus-ring hover:bg-surface-hover flex min-h-11 min-w-0 flex-col items-center gap-1 rounded-lg px-0.5 pb-2 text-xs",
                      active && "bg-brand/10"
                    )}
                    aria-label={`${date.format(day.startsAt * 1000)}, ${count === null ? "no measurement" : showMetric(count, metric)}`}
                    onClick={(event) => {
                      event.preventDefault();
                      setSelected(i);
                    }}
                  >
                    <span
                      className="border-border flex h-24 w-full items-end justify-center gap-0.5 border-b"
                      aria-hidden
                    >
                      {last !== null ? (
                        <span
                          className="border-text-secondary/60 w-1/4 max-w-3 rounded-t border-2 border-dashed"
                          style={{
                            height: `${Math.max(3, (last / max) * 95)}%`,
                          }}
                        />
                      ) : null}
                      {count === null ? (
                        <span className="text-text-secondary pb-1">—</span>
                      ) : (
                        <span
                          className={cn(
                            "bg-brand-strong w-1/2 max-w-7 rounded-t",
                            metric === "sats" &&
                              "bg-amber-600 dark:bg-amber-400"
                          )}
                          style={{
                            height: `${Math.max(3, (count / max) * 95)}%`,
                          }}
                        />
                      )}
                    </span>
                    <span
                      className={cn(
                        "text-text-secondary",
                        active && "text-brand-text font-semibold underline"
                      )}
                    >
                      {day.label}
                    </span>
                  </button>
                );
              })}
            </div>
            <div
              className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm"
              aria-live="polite"
            >
              <p className="font-medium tabular-nums">
                {today ? date.format(today.startsAt * 1000) : "This week"} ·{" "}
                {showMetric(values?.[currentDay] ?? null, metric)}
              </p>
              <p className="text-text-secondary text-xs">
                {previous
                  ? "Dashed bars show the previous week"
                  : covered
                    ? "Coverage confirmed for measured relays"
                    : `${availableDays} of 7 days with values · coverage unconfirmed`}
              </p>
            </div>
          </Form>
          <details className="border-border border-t pt-2">
            <summary className="text-link focus-ring min-h-11 w-fit cursor-pointer py-3 text-sm">
              Daily values
            </summary>
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr>
                  <th scope="col" className="text-left">
                    Date
                  </th>
                  <th scope="col" className="text-right">
                    This week
                  </th>
                  {previous ? (
                    <th scope="col" className="text-right">
                      Previous week
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {window.days.map((day, i) => (
                  <tr key={day.startsAt} className="border-border border-t">
                    <th scope="row" className="py-1 text-left font-normal">
                      {date.format(day.startsAt * 1000)}
                    </th>
                    <td className="text-right">
                      {values?.[i] == null ? "Unavailable" : show(values[i])}
                    </td>
                    {previous ? (
                      <td className="text-right">
                        {show(previous[i] ?? null)}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>
      </div>
      {leaders.length ? (
        <section className="space-y-3" aria-labelledby="analytics-top-content">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="analytics-top-content" className="text-h3">
              {displayRank ? "Top Content" : "Recorded content examples"}
            </h2>
            <p className="text-text-secondary text-sm">
              By {names[displayedMetric].toLowerCase()} received this week
            </p>
            {paid ? (
              <AnalyticsLink
                to="/dashboard/analytics?view=content-performance"
                className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
              >
                Explore performance patterns{" "}
                <ArrowRight size={14} aria-hidden />
              </AnalyticsLink>
            ) : null}
          </div>
          <ul className={cn("grid gap-3", paid && "@min-[42rem]:grid-cols-3")}>
            {leaders.map((work) => {
              const preview =
                work.preview ?? buildContentPreview(work.kind, "");
              const label = preview.warning
                ? "Content warning"
                : preview.caption || preview.label;
              const title = <span className="line-clamp-2">{label}</span>;
              return (
                <li
                  key={work.id}
                  className="border-border bg-surface overflow-hidden rounded-xl border"
                >
                  {preview.thumbnail && !preview.warning ? (
                    <img
                      className="aspect-video w-full object-cover"
                      src={preview.thumbnail.url}
                      alt={preview.thumbnail.alt}
                      loading="lazy"
                    />
                  ) : null}
                  <div className="space-y-2 p-4">
                    <p className="text-text-secondary text-xs">
                      {displayRank ? `#${work.rank} · ` : ""}
                      {date.format(work.published_at * 1000)} · {preview.label}
                    </p>
                    {paid ? (
                      <AnalyticsLink
                        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
                        to={`/dashboard/analytics?view=content&event=${work.id}`}
                        restoreFocusOnBack={`overview-work-${work.id}`}
                      >
                        {title}
                        <ArrowRight size={14} aria-hidden />
                      </AnalyticsLink>
                    ) : (
                      <p className="font-medium">{title}</p>
                    )}
                    <p className="text-text flex items-center gap-1 text-lg tabular-nums">
                      <BarChart3 size={15} aria-hidden /> {show(work.value)}{" "}
                      <span className="text-text-secondary text-sm">
                        {names[displayedMetric].toLowerCase()}
                      </span>
                    </p>
                    <p className="text-text-secondary text-xs">
                      {show(work.reactions)} reactions · {show(work.replies)}{" "}
                      replies · {show(work.reposts)} reposts
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
          {paid && leaders.length >= 2 ? (
            <PerformanceWorkComparison
              key={`${window.start}-${displayedMetric}-${leaders.map(({ id }) => id).join(",")}`}
              works={leaders}
              confirmed={displayRank}
            />
          ) : null}
        </section>
      ) : null}
      {data ? (
        <p className="text-text-secondary text-xs">
          NostrMash · Checked {date.format(Date.parse(data.measuredAt))}
        </p>
      ) : null}
    </div>
  );
}

function MetricTile({
  label,
  value,
  observed,
  children,
}: {
  label: string;
  value: Value;
  observed?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="border-border flex min-w-0 flex-col gap-1 border-r border-b p-3 sm:p-5">
      <dt className="text-text-secondary text-sm">{label}</dt>
      <dd
        className="text-h2 leading-tight tabular-nums"
        aria-label={value === null ? "Unavailable" : undefined}
      >
        {show(value)}
      </dd>
      {children ? (
        <dd className="text-text-secondary flex flex-wrap gap-x-2 text-xs">
          {children}
        </dd>
      ) : null}
      {observed && value !== null ? (
        <dd className="text-text-secondary text-xs">Recorded</dd>
      ) : null}
    </div>
  );
}
