import { ArrowLeft } from "lucide-react";
import { Form, Link } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import type { loadAnalyticsTrends } from "./weekly-review.server";

type Trends = Awaited<ReturnType<typeof loadAnalyticsTrends>>;
const formatter = new Intl.NumberFormat();
const path = "/dashboard/analytics";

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
        {weeks.map(({ id, label, totals }, index) => {
          const value = totals?.[metric];
          const coverage = totals?.[detail];
          return (
            <li className="grid gap-1" key={label}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                {id ? (
                  <Link
                    className="text-link focus-ring"
                    to={`${path}?view=${detail}&review=${id}`}
                  >
                    {label}
                  </Link>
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
                {coverage === "covered"
                  ? "Indexed coverage confirmed"
                  : coverage === "observed"
                    ? "Indexed observations"
                    : "Measurement unavailable"}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function AnalyticsTrendsPage({ data }: { data: Trends }) {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <Link
        to={path}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Weekly review
      </Link>
      <PageHeader
        title="Account trends"
        subtitle={`Completed weeks · ${data.timezone}`}
      />
      <Form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="view" value="trends" />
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
          </select>
        </label>
        <Button type="submit" className="min-h-11">
          Apply
        </Button>
      </Form>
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
        <h2 className="text-h3">Who came back last week</h2>
        <p className="text-muted text-sm">
          Returning accounts also replied or sent public support in at least one
          of the preceding {data.length === 2 ? "weeks shown" : "three weeks"}.
          This comparison requires confirmed index coverage across all selected
          weeks.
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
