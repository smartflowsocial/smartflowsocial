import { ArrowLeft } from "lucide-react";
import { Form, useNavigation } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import { AnalyticsLink, AnalyticsPeriodField } from "./AnalyticsNavigation";
import type { WeeklyRecovery } from "./weekly-history.server";
import type { loadAnalyticsTrends } from "./weekly-review.server";

type Trends = Awaited<ReturnType<typeof loadAnalyticsTrends>>;
const formatter = new Intl.NumberFormat("en");
const path = "/dashboard/analytics";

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
  if (result.recovered === 0)
    return result.failed > 0
      ? "Some weeks could not be checked. Try again shortly."
      : "No additional totals were available in retained history.";
  const weeks = result.recovered === 1 ? "week" : "weeks";
  return `Saved totals for ${result.recovered} ${weeks}.${result.failed > 0 ? " Some weeks could not be checked." : ""}`;
}

function WeeklySeries({
  weeks,
  metric,
  title,
  detail,
}: {
  weeks: Trends["weeks"];
  metric: "replies" | "sats";
  title: string;
  detail: "conversations" | "support";
}) {
  const scale = Math.max(
    1,
    ...weeks.map(({ totals }) => totals?.[metric] ?? 0)
  );
  return (
    <section className="border-border bg-surface min-w-0 space-y-3 rounded-xl border p-4">
      <h2 className="text-h3">{title}</h2>
      <ul className="space-y-3">
        {weeks.map((week, index) => {
          const { id, label, totals, archivedAt } = week;
          const value = totals?.[metric];
          const coverage = totals?.[detail];
          return (
            <li className="grid gap-1" key={label}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                {id ? (
                  <AnalyticsLink
                    className="text-link focus-ring"
                    to={`${path}?${new URLSearchParams({ view: detail, review: id, period: week.period })}`}
                  >
                    {label}
                  </AnalyticsLink>
                ) : (
                  <span>{label}</span>
                )}
                <span className="tabular-nums">
                  {value == null ? "Unavailable" : formatter.format(value)}
                </span>
              </div>
              <div
                aria-hidden
                className="border-border h-2 rounded-full border"
              >
                {value == null ? null : (
                  <div
                    className={`h-full rounded-full ${coverage === "covered" ? "bg-primary" : "bg-primary/45"}`}
                    style={{ width: `${(100 * value) / scale}%` }}
                  />
                )}
              </div>
              <p className="text-muted text-xs">
                {index === weeks.length - 1 ? "Latest completed week · " : ""}
                {archivedAt ? "Archived totals · " : ""}
                {coverageLabel(week, detail)}
                {archivedAt && metric === "sats" && totals?.receipts != null
                  ? ` · ${formatter.format(totals.receipts)} ${totals.receipts === 1 ? "receipt" : "receipts"}`
                  : ""}
              </p>
            </li>
          );
        })}
      </ul>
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
        subtitle={`Completed weeks · ${data.timezone}`}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Form method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="view" value="trends" />
          <AnalyticsPeriodField />
          <label className="text-sm">
            Compare
            <select
              className="border-border bg-surface focus-ring block min-h-11 rounded-lg border px-3"
              name="weeks"
              key={data.length}
              defaultValue={data.length}
            >
              <option value="2">Last 2 weeks</option>
              <option value="4">Last 4 weeks</option>
              <option value="6">Last 6 weeks</option>
              <option value="12">Last 12 weeks</option>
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
      <p className="text-muted text-sm">
        SmartFlow checks up to three prior weeks while NostrMash retains the
        evidence. Saved detailed reviews link to their conversations and
        receipts. Browse older saved totals in{" "}
        <AnalyticsLink
          to={`${path}?view=history`}
          className="text-link focus-ring"
        >
          History
        </AnalyticsLink>
        .
      </p>
      {recovery && !checking ? (
        <p role="status" className="text-muted text-sm">
          {recoveryLabel(recovery)}
        </p>
      ) : null}
      <div className="grid gap-3 lg:grid-cols-2">
        <WeeklySeries
          weeks={data.weeks}
          metric="replies"
          title="Direct replies"
          detail="conversations"
        />
        <WeeklySeries
          weeks={data.weeks}
          metric="sats"
          title="Sats in indexed receipts"
          detail="support"
        />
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
