import { ArrowLeft, ChevronDown } from "lucide-react";
import { Form, useNavigation } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { AnalyticsLink, AnalyticsPeriodField } from "./AnalyticsNavigation";
import { AnalyticsPerformanceHistory } from "./AnalyticsPerformanceHistory";
import type { WeeklyRecovery } from "./weekly-history.server";
import type { loadAnalyticsTrends } from "./weekly-review.server";
import { trendFamilies, trendLengths, type TrendMetric } from "./weekly-trends";

type Trends = Awaited<ReturnType<typeof loadAnalyticsTrends>>;
const formatter = new Intl.NumberFormat("en");
const signed = new Intl.NumberFormat("en", { signDisplay: "exceptZero" });
const path = "/dashboard/analytics";
const titles = { replies: "Direct replies", sats: "Sats in indexed receipts" };

function coverageLabel(
  week: Trends["weeks"][number],
  family: "conversations" | "support"
) {
  const status = week.totals?.[family];
  if (status === "covered") return "Indexed coverage confirmed";
  if (status === "observed") return "Indexed observations";
  if (status === "limited") return "Evidence limit reached";
  const reason = week.provenance?.coverage[`${family}_reason`];
  if (week.outsideHistory || reason === "outside_retention")
    return "Outside retained history";
  if (status === "pending") return "Index coverage pending";
  return "Awaiting a history check";
}

function recoveryLabel(result: WeeklyRecovery) {
  if (result.status === "busy")
    return "A history check ran recently. Try again in a few minutes.";
  if (result.status === "unavailable")
    return "NostrMash’s history check is unavailable. Try again shortly.";
  if (result.recovered === 0 && result.performanceRecovered) return "";
  if (result.recovered === 0)
    return result.failed > 0
      ? "Some weeks could not be checked. Try again shortly."
      : "No additional totals were available in retained history.";
  const weeks = result.recovered === 1 ? "week" : "weeks";
  return `Saved totals for ${result.recovered} ${weeks}.${result.failed > 0 ? " Some weeks could not be checked." : ""}`;
}

function periodValue(value: number | null) {
  return value == null ? "Unavailable" : formatter.format(value);
}

function TrendSummary({
  label,
  period,
  weeks,
}: {
  label: string;
  period: Trends["metrics"][TrendMetric]["selected"];
  weeks: number;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted text-xs">{label}</dt>
      <dd className="mt-1 text-lg font-semibold break-words tabular-nums">
        {periodValue(period.total)}
      </dd>
      <dd className="text-muted text-xs">
        {period.measuredWeeks} of {weeks} weeks measured
        {period.measuredWeeks > period.coveredWeeks
          ? ` · ${period.coveredWeeks} confirmed`
          : ""}
      </dd>
    </div>
  );
}

function WeeklySeries({ data, metric }: { data: Trends; metric: TrendMetric }) {
  const { weeks, metrics, rangeLabel } = data;
  const detail = trendFamilies[metric];
  const { selected, previous, change } = metrics[metric];
  const scale = Math.max(
    1,
    ...weeks.map(({ totals }) => totals?.[metric] ?? 0)
  );
  return (
    <section className="border-border bg-surface min-w-0 space-y-4 rounded-2xl border p-4 sm:p-5">
      <h2 className="text-h3">{titles[metric]}</h2>
      <dl className="grid grid-cols-2 gap-3">
        <TrendSummary
          label="Selected period"
          period={selected}
          weeks={data.length}
        />
        <TrendSummary
          label="Preceding period"
          period={previous}
          weeks={data.length}
        />
      </dl>
      {change !== null ? (
        <p className="text-sm">
          {change === 0 ? "No change" : signed.format(change)} from the
          preceding period
        </p>
      ) : null}
      <figure>
        <figcaption className="sr-only">
          Weekly {titles[metric].toLowerCase()} during {rangeLabel}. Exact
          values and coverage are available below.
        </figcaption>
        <div aria-hidden className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
          <div className="text-muted flex flex-col justify-between text-right text-xs tabular-nums">
            <span>{formatter.format(scale)}</span>
            <span>0</span>
          </div>
          <div className="border-border relative h-28 border-b sm:h-36">
            <div className="border-border absolute inset-0 border-t" />
            <div className="border-border absolute inset-x-0 top-1/2 border-t border-dashed" />
            <div
              className="absolute inset-0 grid items-end justify-items-center gap-px sm:gap-0.5"
              style={{
                gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`,
              }}
            >
              {weeks.map(({ period, totals }) => {
                const value = totals?.[metric];
                return value == null ? (
                  <span
                    key={period}
                    className="border-muted mb-0.5 w-full max-w-3 border-t border-dashed"
                  />
                ) : (
                  <span
                    key={period}
                    className={cn(
                      "min-h-0.5 w-full max-w-9 rounded-t-sm",
                      totals?.[detail] === "covered"
                        ? "bg-primary"
                        : "bg-primary/45"
                    )}
                    style={{ height: `${(100 * value) / scale}%` }}
                  />
                );
              })}
            </div>
          </div>
          <div className="text-muted col-start-2 flex justify-between text-xs">
            <span>{weeks[0]?.shortLabel}</span>
            <span>{weeks.at(-1)?.shortLabel}</span>
          </div>
        </div>
      </figure>
      <details className="group border-border border-t pt-1">
        <summary className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium">
          Weekly values for {metric === "replies" ? "replies" : "sats"}
          <ChevronDown
            size={16}
            aria-hidden
            className="text-muted shrink-0 group-open:rotate-180"
          />
        </summary>
        <ul className="divide-border divide-y">
          {[...weeks].reverse().map((week) => (
            <li key={week.period} className="space-y-1 py-2 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span>{week.label}</span>
                <span className="font-medium tabular-nums">
                  {periodValue(week.totals?.[metric] ?? null)}
                </span>
              </div>
              <p className="text-muted text-xs">
                {week.archivedAt ? "Archived totals · " : ""}
                {coverageLabel(week, detail)}
                {metric === "sats" && week.totals?.receipts != null
                  ? ` · ${formatter.format(week.totals.receipts)} ${week.totals.receipts === 1 ? "receipt" : "receipts"}`
                  : ""}
              </p>
              {week.id ? (
                <AnalyticsLink
                  className="text-link focus-ring inline-flex min-h-11 items-center"
                  aria-label={`${metric === "replies" ? "Read conversations" : "View receipts"} for ${week.label}`}
                  restoreFocusOnBack={`trend-${metric}-${week.period}`}
                  to={`${path}?${new URLSearchParams({ view: detail, review: week.id, period: week.period })}`}
                >
                  {metric === "replies"
                    ? "Read conversations"
                    : "View receipts"}
                </AnalyticsLink>
              ) : null}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export function AnalyticsTrendsPage({
  data,
  recovery,
}: {
  data: Trends;
  recovery?: WeeklyRecovery;
}) {
  const navigation = useNavigation();
  const checking = navigation.formData?.get("intent") === "recover-history";
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <AnalyticsLink
        to={path}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Weekly review
      </AnalyticsLink>
      <PageHeader
        title="Account trends"
        subtitle={`${data.rangeLabel} · ${data.timezone}`}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Form method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="view" value="trends" />
          <AnalyticsPeriodField />
          <label className="text-sm">
            Date range
            <select
              className="border-border bg-surface focus-ring block min-h-11 rounded-lg border px-3"
              name="weeks"
              key={data.length}
              defaultValue={data.length}
            >
              {trendLengths.map((length) => (
                <option key={length} value={length}>
                  {length} completed weeks
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" className="min-h-11">
            Apply
          </Button>
        </Form>
        {data.isHistorical ? null : (
          <Form
            method="post"
            action={`${path}?view=trends&weeks=${data.length}${data.period ? `&period=${data.period}` : ""}`}
          >
            <Button
              type="submit"
              name="intent"
              value="recover-history"
              className="min-h-11"
              variant="outline"
              disabled={checking}
            >
              {checking ? "Checking history…" : "Recover earlier weeks"}
            </Button>
          </Form>
        )}
      </div>
      <div className="text-muted space-y-1 text-sm">
        <p>Preceding period · {data.precedingLabel}</p>
        <p>
          Solid bars show confirmed coverage. Lighter bars show indexed
          observations. Dashed marks show weeks without a count. Changes require
          confirmed coverage and matching metric definitions throughout both
          periods.
        </p>
      </div>
      {recovery && !checking ? (
        <p role="status" className="text-muted text-sm">
          {recoveryLabel(recovery)}
          {recovery.performanceRecovered ? (
            <>
              {" "}
              Added engagement counts for{" "}
              {formatter.format(recovery.performanceRecovered)}{" "}
              {recovery.performanceRecovered === 1 ? "week" : "weeks"}.
            </>
          ) : null}
        </p>
      ) : null}
      <AnalyticsPerformanceHistory history={data.performanceHistory} />
      <div className="grid gap-3 lg:grid-cols-2">
        <WeeklySeries data={data} metric="replies" />
        <WeeklySeries data={data} metric="sats" />
      </div>
      <section className="border-border bg-surface space-y-3 rounded-xl border p-4">
        <h2 className="text-h3">
          {data.isHistorical
            ? "Who came back in the selected week"
            : "Who came back last week"}
        </h2>
        <p className="text-muted text-sm">
          Returning accounts also replied or sent public support in at least one
          of the preceding {data.comparisonLength - 1}{" "}
          {data.comparisonLength === 2 ? "week" : "weeks"}. This comparison
          requires confirmed detailed coverage for those weeks.
        </p>
        <dl className="grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-sm">Returning reply accounts</dt>
            <dd className="text-h3 tabular-nums">
              {data.audience?.returning == null
                ? "Unavailable"
                : formatter.format(data.audience.returning)}
            </dd>
          </div>
          <div>
            <dt className="text-sm">Returning public supporters</dt>
            <dd className="text-h3 tabular-nums">
              {data.supporters?.returning == null
                ? "Unavailable"
                : formatter.format(data.supporters.returning)}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
