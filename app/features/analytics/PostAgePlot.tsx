import { lazy, Suspense } from "react";

import type { postAgeRows } from "./post-age";

const PostAgeChart = lazy(() => import("./PostAgeChart"));

type Point = ReturnType<typeof postAgeRows>[number] & {
  second?: number | null;
};

export function PostAgePlot({
  rows,
  horizon,
  unit,
  compare = false,
}: {
  rows: Point[];
  horizon: 48 | 720;
  unit: string;
  compare?: boolean;
}) {
  const max = Math.max(
    1,
    ...rows.flatMap((row) => [
      row.value ?? 0,
      row.second ?? 0,
      row.range?.[1] ?? 0,
    ])
  );
  const percent = (value: number) => `${(value / max) * 100}%`;
  const height = (value: number | null) =>
    value === null ? 0 : `max(2px, ${percent(value)})`;
  return (
    <div className="group/post-chart relative h-56 min-w-0 sm:h-64">
      <div
        aria-hidden="true"
        data-testid="post-age-static-plot"
        className="pointer-events-none absolute inset-0 flex flex-col gap-1 group-has-[svg.recharts-surface]/post-chart:hidden"
      >
        <p className="text-muted text-right text-xs tabular-nums">
          {new Intl.NumberFormat().format(max)} {unit}
        </p>
        <div className="border-border flex grow items-end gap-px border-b border-l">
          {rows.map((row) => (
            <div
              key={row.hour}
              className="relative flex h-full min-w-0 flex-1 items-end"
            >
              {row.range && !compare ? (
                <span
                  className="bg-brand/15 absolute inset-x-0"
                  style={{
                    bottom: percent(row.range[0] ?? 0),
                    height: percent((row.range[1] ?? 0) - (row.range[0] ?? 0)),
                  }}
                />
              ) : null}
              {row.typical !== null && !compare ? (
                <span
                  className="bg-text-secondary absolute inset-x-0 h-px"
                  style={{ bottom: percent(row.typical) }}
                />
              ) : null}
              <span
                className="bg-brand-strong z-1 min-w-0 flex-1 rounded-t-sm"
                style={{ height: height(row.value) }}
              />
              {compare ? (
                <span
                  className="bg-chart-2 z-1 min-w-0 flex-1 rounded-t-sm"
                  style={{ height: height(row.second ?? null) }}
                />
              ) : null}
            </div>
          ))}
        </div>
        <div className="text-muted flex justify-between text-xs">
          <span>{horizon === 48 ? "1 hour" : "1 day"}</span>
          <span>{horizon === 48 ? "48 hours" : "30 days"}</span>
        </div>
      </div>
      <Suspense fallback={null}>
        <PostAgeChart
          rows={rows}
          horizon={horizon}
          unit={unit}
          compare={compare}
        />
      </Suspense>
    </div>
  );
}
