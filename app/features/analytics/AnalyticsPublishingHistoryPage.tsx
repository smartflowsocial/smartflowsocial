import { ArrowLeft, ArrowRight } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import { AnalyticsLink, analyticsPath } from "./AnalyticsNavigation";
import { deliveryCount } from "./publishing-delivery";
import type { PublishingHistoryView } from "./publishing-history.server";
import { DeliveryBar } from "./PublishingDelivery";

const number = new Intl.NumberFormat("en");
const input =
  "border-border bg-surface focus-ring block min-h-11 w-full rounded-lg border px-3";
const legend = [
  ["Published on time", "bg-primary"],
  ["Published late", "bg-amber-500 dark:bg-amber-400"],
  ["Other outcomes", "bg-slate-400"],
] as const;

function WeeklyDeliveryChart({ data }: { data: PublishingHistoryView }) {
  const weeks = [...data.timeline].reverse();
  const max = Math.max(
    1,
    ...weeks.map((week) => deliveryCount(week.totals ?? {}))
  );
  const saved = weeks.filter(({ totals }) => totals !== null).length;
  return (
    <figure className="border-border bg-surface space-y-3 rounded-xl border p-4">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-h3">Weekly queue outcomes</h2>
        <span className="text-muted text-sm">
          {saved} of {weeks.length} weeks saved
        </span>
      </figcaption>
      {saved ? (
        <>
          <div
            aria-hidden="true"
            className="border-border grid h-28 items-end gap-px border-b sm:h-40 sm:gap-1"
            style={{
              gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`,
            }}
          >
            {weeks.map((week) => {
              const { totals } = week;
              if (!totals)
                return (
                  <div
                    key={week.from}
                    className="border-muted/40 border-b-2 border-dotted"
                  />
                );
              const total = deliveryCount(totals);
              const onTime = totals["on-time"] ?? 0;
              const late = totals.late ?? 0;
              const segments = [onTime, late, total - onTime - late];
              return (
                <div
                  key={week.from}
                  className="bg-border flex min-h-0.5 flex-col-reverse overflow-hidden rounded-t-xs"
                  style={{ height: `${(100 * total) / max}%` }}
                  title={`${week.label} · ${number.format(total)} due`}
                >
                  {legend.map(([label, color], index) => {
                    const value = segments[index];
                    if (!value) return null;
                    return (
                      <div
                        key={label}
                        className={color}
                        style={{ height: `${(100 * value) / total}%` }}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
          <div
            aria-hidden="true"
            className="text-muted flex justify-between text-xs tabular-nums"
          >
            <span>{weeks[0]?.from}</span>
            <span>{weeks.at(-1)?.from}</span>
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {legend.map(([label, color]) => (
              <li
                key={label}
                className="text-muted inline-flex items-center gap-1.5"
              >
                <span
                  aria-hidden="true"
                  className={`size-2 rounded-full ${color}`}
                />
                {label}
              </li>
            ))}
          </ul>
          <p className="text-muted text-xs">
            The chart uses the latest saved check for each week.
          </p>
        </>
      ) : (
        <p className="text-muted text-sm">
          No weeks have a saved queue measurement in this range.
        </p>
      )}
    </figure>
  );
}

function SavedDeliveryWeek({
  week,
  timezone,
}: {
  week: NonNullable<PublishingHistoryView["selected"]>;
  timezone: string;
}) {
  return (
    <section aria-labelledby="saved-week-heading" className="space-y-3">
      <h2 className="text-h3" id="saved-week-heading">
        {week.label}
      </h2>
      {week.snapshots.map((snapshot) => {
        const total = deliveryCount(snapshot.totals);
        const shownAt = new Intl.DateTimeFormat("en", {
          timeZone: snapshot.timezone,
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(snapshot.capturedAt));
        return (
          <div
            className="border-border bg-surface space-y-3 rounded-xl border p-4"
            key={snapshot.start}
          >
            <p className="text-muted text-sm">
              Saved <time dateTime={snapshot.capturedAt}>{shownAt}</time> ·{" "}
              {snapshot.timezone}
            </p>
            <p className="text-h2 tabular-nums">{number.format(total)} due</p>
            {total ? <DeliveryBar counts={snapshot.totals} /> : null}
            <p className="text-muted text-xs">
              On time uses a {snapshot.graceMinutes}-minute allowance after the
              saved slot.
            </p>
            {snapshot.groups.length ? (
              <details className="border-border rounded-lg border px-3">
                <summary className="focus-ring flex min-h-11 cursor-pointer items-center text-sm font-medium">
                  View saved queue breakdown
                </summary>
                <ul className="divide-border divide-y">
                  {snapshot.groups.map((group) => (
                    <li key={group.id} className="min-w-0 space-y-2 py-3">
                      <p className="font-medium wrap-anywhere">
                        {group.name}{" "}
                        <span className="text-muted text-sm tabular-nums">
                          · {number.format(deliveryCount(group.counts))} due
                        </span>
                      </p>
                      <DeliveryBar counts={group.counts} />
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {snapshot.timezone === timezone ? (
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
                to={`${analyticsPath}?${new URLSearchParams({ view: "publishing", from: snapshot.from, to: snapshot.to })}`}
                restoreFocusOnBack={`saved-delivery-${snapshot.start}`}
              >
                View current publishing records{" "}
                <ArrowRight size={14} aria-hidden />
              </AnalyticsLink>
            ) : null}
          </div>
        );
      })}
      {!week.snapshots.length ? (
        <p className="text-muted text-sm">
          No queue outcomes were saved for this week.
        </p>
      ) : null}
    </section>
  );
}

export function AnalyticsPublishingHistoryPage({
  data,
}: {
  data: PublishingHistoryView;
}) {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6">
      <AnalyticsLink
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
        to={`${analyticsPath}?view=publishing`}
      >
        <ArrowLeft size={16} aria-hidden /> Publishing
      </AnalyticsLink>
      <PageHeader
        title="Saved queue history"
        subtitle="SmartFlow records one publishing snapshot per completed week, beginning 24 hours after it ends."
      />
      <Form
        method="get"
        action={analyticsPath}
        key={`${data.weeks}/${data.through}/${data.selected?.from ?? ""}`}
        className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
      >
        <input type="hidden" name="view" value="publishing-history" />
        <label className="min-w-0 text-sm">
          History range
          <select
            className={input}
            name="deliveryWeeks"
            defaultValue={data.weeks}
          >
            <option value="13">Last 13 completed weeks</option>
            <option value="26">Last 26 completed weeks</option>
            <option value="52">Last 52 completed weeks</option>
          </select>
        </label>
        <label className="min-w-0 text-sm">
          Through week of
          <input
            className={input}
            name="deliveryThrough"
            type="date"
            defaultValue={data.through}
            max={data.latestDay}
          />
        </label>
        <label className="min-w-0 text-sm">
          Week to inspect
          <select
            className={input}
            name="deliveryWeek"
            defaultValue={data.selected?.from}
          >
            {data.timeline.map(({ from, label, totals }) => (
              <option key={from} value={from}>
                {label}
                {totals === null ? " · No capture" : ""}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" className="min-h-11">
          Apply
        </Button>
      </Form>
      <WeeklyDeliveryChart data={data} />
      {data.selected ? (
        <SavedDeliveryWeek week={data.selected} timezone={data.timezone} />
      ) : null}
    </div>
  );
}
