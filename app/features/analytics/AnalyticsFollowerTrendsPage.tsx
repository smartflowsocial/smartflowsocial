import { ArrowLeft, ArrowRight, ChevronDown } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import {
  AnalyticsLink,
  AnalyticsPeriodField,
  analyticsPath,
} from "./AnalyticsNavigation";
import type { AudienceMetric } from "./audience-observation";
import { followerTrendLengths } from "./follower-trends";
import type { FollowerTrends } from "./follower-trends.server";

const counts = new Intl.NumberFormat("en");
const differences = new Intl.NumberFormat("en", { signDisplay: "exceptZero" });
const inputClass =
  "border-border bg-surface focus-ring block min-h-11 max-w-full rounded-lg border px-3 text-sm";
const linkClass =
  "text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm";

function rangeLink(length: number, through: string) {
  return `${analyticsPath}?${new URLSearchParams({
    view: "followers",
    days: String(length),
    through,
  })}`;
}

function ObservationChart({ data }: { data: FollowerTrends }) {
  const values = data.points.map((point) => point.count);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const padding = Math.max(1, Math.ceil((high - low) / 10));
  const top = high + padding;
  const bottom = Math.max(0, low - padding);
  return (
    <figure className="space-y-2">
      <figcaption className="text-muted text-sm">
        Each point is the last saved check that day. Gaps mark days without a
        measurement.
      </figcaption>
      <div
        aria-hidden
        className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2"
      >
        <div className="text-muted flex flex-col justify-between text-right text-xs tabular-nums">
          <span>{counts.format(top)}</span>
          <span>{counts.format(bottom)}</span>
        </div>
        <div className="border-border relative h-36 border-y sm:h-52">
          <div className="border-border absolute inset-x-0 top-1/2 border-t border-dashed" />
          {data.points.map((point) => (
            <span
              key={point.checkedAt}
              className="bg-brand-strong absolute size-1.5 -translate-x-1/2 translate-y-1/2 rounded-full sm:size-2"
              style={{
                left: `${(point.index / (data.length - 1)) * 100}%`,
                bottom: `${((point.count - bottom) / (top - bottom)) * 100}%`,
              }}
            />
          ))}
        </div>
        <div className="text-muted col-start-2 flex flex-wrap justify-between gap-x-2 text-xs">
          <span>{data.fromLabel}</span>
          <span>{data.throughLabel}</span>
        </div>
      </div>
    </figure>
  );
}

const gapLabels = {
  pending: "Pending",
  stale: "Stale",
  unknown: "Unknown",
  unavailable: "Unavailable",
} as const;

function metricValue(metric: AudienceMetric) {
  return metric.status === "ready"
    ? counts.format(metric.count)
    : gapLabels[metric.status];
}

function VersionedAudienceHistory({
  points,
}: {
  points: NonNullable<FollowerTrends["audiencePoints"]>;
}) {
  return (
    <section
      aria-labelledby="versioned-audience-history"
      className="border-border bg-surface min-w-0 space-y-3 rounded-2xl border p-4 sm:p-5"
    >
      <h2 className="text-h3" id="versioned-audience-history">
        Versioned audience history
      </h2>
      <p className="text-muted text-sm">
        Observed followers are indexed by NostrMash. Qualified followers also
        meet its audience rules. Days without a saved check are gaps.
      </p>
      {points.length === 0 ? (
        <p className="text-muted text-sm">
          No saved versioned audience checks in this period.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-border border-b">
              <tr>
                <th scope="col">Checked</th>
                <th scope="col" className="text-right">
                  Observed followers
                </th>
                <th scope="col" className="text-right">
                  Qualified followers
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {[...points].reverse().map((point) => (
                <tr key={point.checkedAt}>
                  <td className="py-2 pr-3">
                    <time dateTime={point.checkedAt}>{point.checkLabel}</time>
                  </td>
                  <td className="text-right tabular-nums">
                    {metricValue(point.observed)}
                  </td>
                  <td className="text-right tabular-nums">
                    {metricValue(point.qualified)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AnalyticsFollowerTrendsPage({
  data,
}: {
  data: FollowerTrends;
}) {
  const { latest, first, change } = data;
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <AnalyticsLink
        to={`${analyticsPath}?view=audience`}
        className={linkClass}
      >
        <ArrowLeft size={16} aria-hidden /> Audience
      </AnalyticsLink>
      <PageHeader
        title="Follower trends"
        subtitle={`${data.label} · ${data.timezone}`}
      />
      {data.current ? (
        <section
          className="border-border bg-surface space-y-3 rounded-xl border p-4"
          aria-label="Local audience"
        >
          <h2 className="font-semibold">Local audience</h2>
          <dl className="grid gap-3 sm:grid-cols-3">
            {(
              [
                ["Observed followers", data.current.observed],
                ["Qualified followers", data.current.qualified],
                ["Following", data.current.following],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted text-sm">{label}</dt>
                <dd className="text-lg font-semibold tabular-nums">
                  {typeof value === "number" ? counts.format(value) : value}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-muted text-sm">
            NostrMash counts followers from the lists it has indexed. Qualified
            followers are within three follow steps of its trust seeds,
            excluding flagged spam. Following comes from your signed list.
          </p>
          <p className="text-muted text-xs">
            Checked{" "}
            <time dateTime={data.current.checkedAt}>
              {data.current.checkedAt.slice(0, 16).replace("T", " ")} UTC
            </time>
            . This check stays separate from saved trends.
          </p>
        </section>
      ) : null}
      <Form
        method="get"
        className="flex flex-wrap items-end gap-3"
        key={`${data.through}/${data.length}`}
      >
        <input type="hidden" name="view" value="followers" />
        <AnalyticsPeriodField />
        <label className="min-w-0 text-sm">
          Date range
          <select className={inputClass} name="days" defaultValue={data.length}>
            {followerTrendLengths.map((length) => (
              <option key={length} value={length}>
                {length} days
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-sm">
          Through
          <input
            type="date"
            className={inputClass}
            name="through"
            max={data.today}
            defaultValue={data.through}
            required
          />
        </label>
        <Button type="submit" className="min-h-11">
          Apply
        </Button>
      </Form>
      {data.invalidDate ? (
        <p role="status" className="text-muted text-sm">
          Choose a valid end date through {data.today}.
        </p>
      ) : null}
      <nav aria-label="Follower periods" className="flex flex-wrap gap-x-4">
        <AnalyticsLink
          to={rangeLink(data.length, data.previous)}
          className={linkClass}
        >
          <ArrowLeft size={14} aria-hidden /> Earlier period
        </AnalyticsLink>
        {data.next ? (
          <AnalyticsLink
            to={rangeLink(data.length, data.next)}
            className={linkClass}
          >
            Later period <ArrowRight size={14} aria-hidden />
          </AnalyticsLink>
        ) : null}
      </nav>
      <section className="border-border bg-surface min-w-0 space-y-5 rounded-2xl border p-4 sm:p-5">
        <h2 className="text-h3">Indexed followers</h2>
        {latest ? (
          <>
            <dl className="grid gap-3 sm:grid-cols-3">
              <div>
                <dt className="text-muted text-sm">Latest observation</dt>
                <dd className="text-h2 tabular-nums">
                  {counts.format(latest.count)}
                </dd>
                <dd className="text-muted text-sm">
                  <time dateTime={latest.checkedAt}>{latest.checkLabel}</time>
                </dd>
              </div>
              <div>
                <dt className="text-muted text-sm">Change in indexed count</dt>
                {change === null ? (
                  <dd className="text-muted text-sm">
                    {data.comparisonHeld
                      ? "Coverage changed"
                      : "Needs two observed days"}
                  </dd>
                ) : (
                  <>
                    <dd className="text-h2 tabular-nums">
                      {differences.format(change)}
                    </dd>
                    <dd className="text-muted text-sm">
                      {first?.date} to {latest.date}
                    </dd>
                  </>
                )}
              </div>
              <div>
                <dt className="text-muted text-sm">Days measured</dt>
                <dd className="text-h2 tabular-nums">
                  {data.points.length} / {data.length}
                </dd>
                <dd className="text-muted text-sm">NostrMash</dd>
              </div>
            </dl>
            {data.comparisonHeld ? (
              <p className="text-muted text-sm">
                NostrMash rebuilt its graph on December 16, 2026. These
                observations lack comparable coverage, so the chart and change
                are unavailable. You can still review each saved count below.
              </p>
            ) : (
              <ObservationChart data={data} />
            )}
            <details className="group border-border border-t pt-1">
              <summary className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium">
                View exact observations
                <ChevronDown
                  size={16}
                  aria-hidden
                  className="text-muted shrink-0 group-open:rotate-180"
                />
              </summary>
              <table className="w-full text-left text-sm">
                <thead className="border-border border-b">
                  <tr>
                    <th scope="col">Checked</th>
                    <th scope="col" className="text-right">
                      Followers
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {[...data.points].reverse().map((point) => (
                    <tr key={point.checkedAt}>
                      <td className="py-2 pr-3">
                        <time dateTime={point.checkedAt}>
                          {point.checkLabel}
                        </time>
                      </td>
                      <td className="text-right tabular-nums">
                        {counts.format(point.count)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </>
        ) : (
          <p className="text-muted text-sm">
            No follower observations in this period.
          </p>
        )}
      </section>
      <p className="text-muted text-sm">
        Each observation records the size of the locally indexed audience.
        Changes can reflect follow activity or changes in NostrMash’s graph
        coverage.
      </p>
      {data.audiencePoints ? (
        <VersionedAudienceHistory points={data.audiencePoints} />
      ) : null}
      <AnalyticsLink
        to={`${analyticsPath}?view=history&category=audience`}
        className={linkClass}
      >
        Browse saved follower history <ArrowRight size={14} aria-hidden />
      </AnalyticsLink>
    </div>
  );
}
