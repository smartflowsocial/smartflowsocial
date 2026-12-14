import { Form } from "react-router";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import type { WorkActivityHistory as SavedActivity } from "./data/work-activity.server";

const number = new Intl.NumberFormat();
const dateField =
  "border-border bg-surface focus-ring block min-h-11 max-w-full rounded-lg border px-3";

export function WorkActivityHistory({
  data,
  eventId,
}: {
  data: SavedActivity | null | undefined;
  eventId: string;
}) {
  if (!data) return null;
  const amounts = data.days.map(({ counts }) =>
    counts ? counts.reactions + counts.replies + counts.reposts : null
  );
  const present = amounts.filter((value) => value !== null);
  const total = present.reduce((sum, value) => sum + value, 0);
  const max = Math.max(1, ...present);
  const covered = data.days.filter((day) => day.coverage === "covered").length;
  const date = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const label = (day: string) => date.format(new Date(`${day}T00:00:00Z`));
  return (
    <section
      className="border-border bg-surface min-w-0 space-y-3 rounded-xl border p-4"
      aria-labelledby="work-activity-heading"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="work-activity-heading" className="text-h3">
          Daily engagement on this post
        </h3>
        <p className="text-text-secondary text-sm">
          {data.timezone} · Saved from NostrMash
        </p>
      </div>
      <Form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="view" value="content" />
        <input type="hidden" name="event" value={eventId} />
        <label className="min-w-0 text-sm">
          From
          <input
            className={dateField}
            type="date"
            name="from"
            defaultValue={data.from}
            max={data.latest}
            required
          />
        </label>
        <label className="min-w-0 text-sm">
          Through
          <input
            className={dateField}
            type="date"
            name="to"
            defaultValue={data.to}
            max={data.latest}
            required
          />
        </label>
        <Button type="submit" variant="outline" className="min-h-11">
          Apply dates
        </Button>
      </Form>
      {present.length ? (
        <>
          <p className="text-sm">
            <strong>{number.format(total)} recorded interactions</strong> ·{" "}
            {covered} of {data.days.length} days with confirmed coverage
          </p>
          <div
            className="border-border flex h-24 items-end gap-px border-b"
            aria-hidden="true"
          >
            {data.days.map((day, index) => {
              const value = amounts[index] ?? null;
              return (
                <div
                  key={day.date}
                  className={cn(
                    "min-w-0 flex-1 rounded-t-sm",
                    value === null
                      ? "bg-border"
                      : day.coverage === "covered"
                        ? "bg-chart-1"
                        : "bg-chart-2/55"
                  )}
                  style={{
                    height:
                      value === null
                        ? 3
                        : Math.max(1, (value / max) * 100) + "%",
                  }}
                />
              );
            })}
          </div>
          <div
            className="text-text-secondary flex justify-between text-xs"
            aria-hidden="true"
          >
            <span>{label(data.days[0]?.date ?? data.from)}</span>
            <span>{label(data.days.at(-1)?.date ?? data.to)}</span>
          </div>
        </>
      ) : (
        <p className="text-text-secondary text-sm">
          No saved daily counts for this post in these dates.
        </p>
      )}
      <p className="text-text-secondary text-xs">
        Counts include direct replies, reactions and native reposts from other
        accounts. Unconfirmed dates can have additional activity. Missing dates
        do not contribute to the total.
      </p>
      {data.days.some((day) => day.coverage) ? (
        <details>
          <summary className="focus-ring text-sm">
            Daily values and coverage
          </summary>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm tabular-nums">
              <thead>
                <tr>
                  <th scope="col" className="p-2">
                    Date
                  </th>
                  <th scope="col" className="p-2 text-right">
                    Reactions
                  </th>
                  <th scope="col" className="p-2 text-right">
                    Replies
                  </th>
                  <th scope="col" className="p-2 text-right">
                    Reposts
                  </th>
                  <th scope="col" className="p-2">
                    Coverage
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.days.map((day) => (
                  <tr className="border-border border-t" key={day.date}>
                    <th scope="row" className="p-2 font-medium">
                      <time dateTime={day.date}>{label(day.date)}</time>
                    </th>
                    <td className="p-2 text-right">
                      {day.counts ? number.format(day.counts.reactions) : "—"}
                    </td>
                    <td className="p-2 text-right">
                      {day.counts ? number.format(day.counts.replies) : "—"}
                    </td>
                    <td className="p-2 text-right">
                      {day.counts ? number.format(day.counts.reposts) : "—"}
                    </td>
                    <td className="p-2">
                      {day.coverage === "covered"
                        ? "Confirmed"
                        : day.coverage === "unconfirmed"
                          ? "Unconfirmed"
                          : day.coverage === "limited"
                            ? "Work limit exceeded"
                            : "No saved day"}
                      {day.corrected ? " · Revised" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </section>
  );
}
