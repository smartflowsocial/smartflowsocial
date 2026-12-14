import { ArrowRight, CalendarClock } from "lucide-react";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type { QueuePerformanceRow } from "./data/queue-performance.server";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

export function QueuePerformance({
  rows,
  timezone,
  overview = false,
}: {
  rows: QueuePerformanceRow[];
  timezone: string;
  overview?: boolean;
}) {
  if (!rows.length) return null;
  const queues = [...new Set(rows.map((row) => row.id))];
  const date = new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <section className="space-y-3" aria-labelledby="queue-performance-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-h3" id="queue-performance-title">
          Queue performance
        </h2>
        {overview ? (
          <AnalyticsLink
            to="/dashboard/analytics?view=publishing"
            className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
            restoreFocusOnBack="overview-queue-performance"
          >
            Compare queues <ArrowRight size={14} aria-hidden />
          </AnalyticsLink>
        ) : null}
      </div>
      <p className="text-text-secondary text-sm">
        First 24 hours of published notes and article versions. Results use the
        queue at publication where recorded. Medians require ten covered
        publications of a format.
      </p>
      <ul className="grid gap-3 md:grid-cols-2">
        {(overview ? queues.slice(0, 4) : queues).map((id) => {
          const formats = rows.filter((row) => row.id === id);
          const queue = formats[0];
          if (!queue) return null;
          const published = formats.reduce(
            (total, row) => total + row.published,
            0
          );
          const params = new URLSearchParams({ view: "content", queue: id });
          const legacy = formats.reduce((total, row) => total + row.legacy, 0);
          const recycled = formats.reduce(
            (total, row) => total + row.recycled,
            0
          );
          return (
            <li
              className="border-border bg-surface min-w-0 space-y-3 rounded-xl border p-4"
              key={id}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <h3 className="font-medium">{queue.name}</h3>
                <p className="text-text-secondary text-sm tabular-nums">
                  {number.format(published)} published
                </p>
              </div>
              <p className="text-text-secondary text-xs">
                {recycled ? `${number.format(recycled)} reused · ` : ""}
                {queue.historicalName && queue.historicalName !== queue.name
                  ? `Recorded as ${queue.historicalName} · `
                  : ""}
                {legacy
                  ? `${number.format(legacy)} based on current queue assignment`
                  : "Queue recorded at publication"}
              </p>
              {formats
                .filter((row) => row.published > 0)
                .map((row) => (
                  <div
                    className="border-border grid gap-1 border-t pt-2 text-sm"
                    key={row.format ?? "unknown"}
                  >
                    <p className="capitalize">
                      {row.format ?? "Format unavailable"} · {row.measured} of{" "}
                      {row.published} measured
                    </p>
                    {row.interactions !== null && row.reposts !== null ? (
                      <p className="text-text-secondary tabular-nums">
                        Median {number.format(row.interactions)} interactions ·{" "}
                        {number.format(row.reposts)} reposts
                      </p>
                    ) : (
                      <p className="text-text-secondary">
                        Too few covered checkpoints for a median
                      </p>
                    )}
                    {row.recycled > 0 && !overview ? (
                      <details className="text-text-secondary">
                        <summary className="focus-ring flex min-h-11 cursor-pointer items-center text-sm font-medium">
                          Original and reused posts
                        </summary>
                        <dl className="grid gap-2 sm:grid-cols-2">
                          <div>
                            <dt>
                              Originals · {number.format(row.originalsMeasured)}{" "}
                              measured
                            </dt>
                            <dd>
                              {row.originalsMedian === null
                                ? "Median unavailable"
                                : `Median ${number.format(row.originalsMedian)} interactions`}
                            </dd>
                          </div>
                          <div>
                            <dt>
                              Reused · {number.format(row.reuseMeasured)}{" "}
                              measured
                            </dt>
                            <dd>
                              {row.reuseMedian === null
                                ? "Median unavailable"
                                : `Median ${number.format(row.reuseMedian)} interactions`}
                            </dd>
                          </div>
                        </dl>
                      </details>
                    ) : null}
                  </div>
                ))}
              <div className="text-text-secondary flex flex-wrap items-center gap-1 text-xs">
                <CalendarClock size={14} aria-hidden />
                {queue.active
                  ? `${number.format(queue.scheduled)} upcoming${queue.held ? ` · ${number.format(queue.held)} held` : ""}`
                  : "Queue inactive"}
              </div>
              {queue.active && queue.recurringSchedule ? (
                <p className="text-sm">
                  {queue.opening
                    ? `Next open slot · ${date.format(Date.parse(queue.opening))}`
                    : "No open slot in the next seven days"}
                </p>
              ) : null}
              {queue.active && queue.nextScheduled ? (
                <p className="text-text-secondary text-xs">
                  Next scheduled ·{" "}
                  {date.format(Date.parse(queue.nextScheduled))}
                </p>
              ) : null}
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
                to={`/dashboard/analytics?${params}`}
                restoreFocusOnBack={`queue-performance-${id}`}
              >
                Inspect posts <ArrowRight size={14} aria-hidden />
              </AnalyticsLink>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
