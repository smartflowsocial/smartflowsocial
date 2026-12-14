import { Scale } from "lucide-react";
import { useId, useState } from "react";

import type { WeeklyPerformanceView } from "./weekly-performance.server";

type Work = NonNullable<WeeklyPerformanceView>["leaders"][number];
const metrics = [
  ["interactions", "Interactions"],
  ["reactions", "Reactions"],
  ["replies", "Direct replies"],
  ["reposts", "Reposts"],
] as const;
const format = new Intl.NumberFormat();
const slotLabels = ["First post", "Second post"];
const workName = (work: Work) =>
  work.preview.warning
    ? "Content warning"
    : work.preview.caption || work.preview.label;

export function PerformanceWorkComparison({
  works,
  confirmed,
}: {
  works: Work[];
  confirmed: boolean;
}) {
  const [picked, setPicked] = useState<[string, string]>(() => [
    works[0]?.id ?? "",
    works[1]?.id ?? "",
  ]);
  const controls = useId();
  const left = works.find((work) => work.id === picked[0]);
  const right = works.find((work) => work.id === picked[1]);
  return (
    <details className="border-border bg-surface rounded-xl border p-4">
      <summary className="text-link focus-ring min-h-11 cursor-pointer py-2 text-sm font-medium">
        <Scale size={17} aria-hidden className="mr-2 inline" />
        Compare posts from this week
      </summary>
      <div className="space-y-3">
        <p className="text-text-secondary text-sm">
          Interactions received during the selected week.{" "}
          {confirmed
            ? "Coverage confirmed for measured relays."
            : "Counts describe recorded activity."}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {picked.map((choice, index) => (
            <label
              key={slotLabels[index]}
              htmlFor={`${controls}-${index}`}
              className="min-w-0 text-sm"
            >
              {slotLabels[index]}
              <select
                id={`${controls}-${index}`}
                className="border-border bg-surface focus-ring block min-h-11 w-full rounded-lg border px-2"
                value={choice}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setPicked(([a, b]) =>
                    index === 0 ? [value, b] : [a, value]
                  );
                }}
              >
                {works.map((work) => (
                  <option
                    key={work.id}
                    value={work.id}
                    disabled={picked[index === 0 ? 1 : 0] === work.id}
                  >
                    {workName(work)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {left && right ? (
          <table className="w-full table-fixed text-sm tabular-nums">
            <caption className="sr-only">
              Recorded weekly interaction comparison
            </caption>
            <thead>
              <tr className="border-border border-b">
                <th scope="col" className="py-2 text-left">
                  Metric
                </th>
                <th scope="col" className="py-2 text-right wrap-anywhere">
                  <span className="line-clamp-3">{workName(left)}</span>
                </th>
                <th scope="col" className="py-2 text-right wrap-anywhere">
                  <span className="line-clamp-3">{workName(right)}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {metrics.map(([metric, label]) => (
                <tr
                  key={metric}
                  className="border-border border-b last:border-b-0"
                >
                  <th scope="row" className="py-2 text-left font-medium">
                    {label}
                  </th>
                  <td className="text-right">{format.format(left[metric])}</td>
                  <td className="text-right">{format.format(right[metric])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </details>
  );
}
