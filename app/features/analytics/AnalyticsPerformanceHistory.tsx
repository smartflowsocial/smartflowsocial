import { useState } from "react";

import { cn } from "~/lib/utils";

import {
  performanceMetrics,
  type PerformanceMetric,
} from "./weekly-performance";
import type { PerformanceHistory } from "./weekly-performance.server";

const labels = {
  posts: "Notes published",
  interactions: "Interactions",
  reactions: "Reactions",
  replies: "Direct replies",
  reposts: "Reposts",
} as const;
const number = new Intl.NumberFormat();
const signed = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero" });
const display = (value: number | null) =>
  value === null ? "Unavailable" : number.format(value);

export function AnalyticsPerformanceHistory({
  history,
}: {
  history: PerformanceHistory;
}) {
  const [metric, setMetric] = useState<PerformanceMetric>("interactions");
  if (!history) return null;
  const { current, currentTotal, formerTotal, formerMeasured, change } =
    history[metric];
  const upper = Math.max(1, ...current.map(({ value }) => value ?? 0));
  const measured = current.filter((week) => week.value !== null).length;
  return (
    <section
      className="border-border bg-surface min-w-0 space-y-4 rounded-2xl border p-4 sm:p-5"
      aria-labelledby="performance-history-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-h3" id="performance-history-heading">
          Saved engagement over time
        </h2>
        <label className="text-sm">
          <span className="sr-only">Saved engagement metric</span>
          <select
            className="border-border bg-surface focus-ring min-h-11 rounded-lg border px-2"
            value={metric}
            onChange={(event) => {
              const next = performanceMetrics.find(
                (item) => item === event.target.value
              );
              if (next) setMetric(next);
            }}
          >
            {performanceMetrics.map((item) => (
              <option value={item} key={item}>
                {labels[item]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <dl className="grid grid-cols-2 gap-3" aria-live="polite">
        <div>
          <dt className="text-text-secondary text-sm">Selected period</dt>
          <dd className="text-h3 tabular-nums">{display(currentTotal)}</dd>
          <dd className="text-text-secondary text-xs">
            {measured} of {current.length} weeks measured
          </dd>
        </div>
        <div>
          <dt className="text-text-secondary text-sm">Preceding period</dt>
          <dd className="text-h3 tabular-nums">{display(formerTotal)}</dd>
          <dd className="text-text-secondary text-xs">
            {formerMeasured} of {current.length} weeks measured
          </dd>
        </div>
      </dl>
      <p className="text-text-secondary text-sm">
        {change === null
          ? "Change is shown when both periods have comparable coverage."
          : `${signed.format(change)} from the preceding period`}
      </p>
      <figure>
        <figcaption className="sr-only">
          {labels[metric]} in saved weekly measurements. Exact dates and values
          follow.
        </figcaption>
        <div
          aria-hidden
          className="border-border grid h-32 items-end gap-px border-y"
          style={{
            gridTemplateColumns: `repeat(${current.length},minmax(0,1fr))`,
          }}
        >
          {current.map(({ start, value, covered }) => (
            <span
              key={start}
              className={cn(
                "mx-auto w-full max-w-9 rounded-t",
                value === null
                  ? "border-text-secondary/60 border-b border-dashed"
                  : covered
                    ? "bg-brand-strong"
                    : "bg-brand-strong/45"
              )}
              style={{
                height:
                  value === null ? 0 : `${Math.max(1, (100 * value) / upper)}%`,
              }}
            />
          ))}
        </div>
        <div
          aria-hidden
          className="text-text-secondary flex flex-wrap justify-between gap-x-1 pt-1 text-xs"
        >
          <span>{current[0]?.label}</span>
          <span>{current.at(-1)?.label}</span>
        </div>
      </figure>
      <details>
        <summary className="text-link focus-ring min-h-11 w-fit cursor-pointer py-3 text-sm">
          Saved weekly values
        </summary>
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr>
              <th scope="col" className="text-left">
                Week
              </th>
              <th scope="col" className="text-right">
                {labels[metric]}
              </th>
            </tr>
          </thead>
          <tbody>
            {[...current].reverse().map(({ label, start, value, covered }) => (
              <tr key={start} className="border-border border-t">
                <th scope="row" className="py-2 text-left font-normal">
                  {label}
                </th>
                <td className="text-right">
                  {display(value)}
                  {value !== null && !covered ? " recorded" : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
