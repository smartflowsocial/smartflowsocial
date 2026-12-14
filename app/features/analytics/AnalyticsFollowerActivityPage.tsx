import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { AnalyticsLink, analyticsPath } from "./AnalyticsNavigation";
import type { FollowerActivityArchiveView } from "./data/follower-activity-archive.server";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const hours = Array.from({ length: 8 }, (_unused, i) => i * 3);
const stamp = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

function ObservationPicker({
  request,
  recent,
  older,
}: Pick<FollowerActivityArchiveView, "request" | "recent" | "older">) {
  return (
    <Form method="get" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="view" value="follower-activity" />
      <label className="text-sm">
        Observation
        <select
          name="snapshot"
          defaultValue={request}
          className="border-border bg-surface focus-ring block min-h-11 max-w-full rounded-lg border px-3"
        >
          <option value="">Latest observation</option>
          <option value="live">Check current activity</option>
          {recent.map((snapshot) => (
            <option key={snapshot.id} value={snapshot.id}>
              {new Intl.DateTimeFormat(undefined, {
                dateStyle: "medium",
                timeZone: snapshot.timezone,
              }).format(snapshot.observedAt)}{" "}
              · {snapshot.timezone}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" variant="outline" className="min-h-11">
        Show observation
      </Button>
      {older ? (
        <AnalyticsLink
          to={`${analyticsPath}?view=follower-activity&snapshot=${encodeURIComponent(older)}`}
          className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
        >
          Older observation
        </AnalyticsLink>
      ) : null}
    </Form>
  );
}

export function AnalyticsFollowerActivityPage({
  data,
  saved,
  request,
  recent,
  older,
}: FollowerActivityArchiveView) {
  const date = data
    ? new Intl.DateTimeFormat(undefined, {
        timeZone: data.timezone,
        dateStyle: "medium",
      })
    : null;
  const peaks =
    data?.buckets
      .filter(
        (bucket) => bucket.status === "covered" && (bucket.active ?? 0) > 0
      )
      .sort(
        (a, b) =>
          (b.active ?? 0) - (a.active ?? 0) ||
          a.weekday - b.weekday ||
          a.hour - b.hour
      )
      .slice(0, 3) ?? [];
  const max = peaks[0]?.active ?? 0;
  const sampled = data?.activity_scope === "posting_sample";
  const postingOnly = data?.activity_scope === "posting" || sampled;
  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-5 px-4 py-6">
      <AnalyticsLink
        to="/dashboard/analytics?view=audience"
        className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
      >
        ← Audience
      </AnalyticsLink>
      <PageHeader
        title={postingOnly ? "Follower posting activity" : "Follower activity"}
        subtitle={
          data && date
            ? `${date.formatRange(data.start * 1000, data.end * 1000 - 1)} · ${data.timezone}`
            : undefined
        }
      />
      <ObservationPicker request={request} recent={recent} older={older} />
      {data && date ? (
        <p className="text-text-secondary text-sm">
          {saved ? "Saved measurement" : "Live measurement"} ·{" "}
          {date.format(new Date(data.measured_at))}
        </p>
      ) : null}
      <p className="text-text-secondary text-sm">
        {postingOnly
          ? "Public note activity from accounts NostrMash indexed as your followers at the time of this measurement."
          : "Public posts, replies, reactions and shares from accounts NostrMash indexed as your followers at the time of this measurement."}{" "}
        Each account counts once per three-hour window.
      </p>
      {!data ? (
        <p className="text-sm">
          {request && request !== "live"
            ? "This saved measurement is unavailable."
            : "Follower activity is currently unavailable."}
        </p>
      ) : data.limited && !sampled ? (
        <p className="text-sm">
          This follower set exceeds the current measurement limit.
        </p>
      ) : data.buckets.length === 0 ? (
        <p className="text-sm">
          There are too few indexed followers to display activity windows.
        </p>
      ) : (
        <>
          <section className="border-border bg-surface space-y-2 rounded-xl border p-4">
            <h2 className="text-h3">Most active measured windows</h2>
            <p className="text-text-secondary text-sm">
              {sampled
                ? `Measured a sample of ${number.format(data.sample_size ?? 0)} out of ${data.limited ? "more than 10,000" : number.format(data.followers)} indexed followers.`
                : `${number.format(data.followers)} indexed followers at the time of measurement.`}
            </p>
            {peaks.length ? (
              <ul className="space-y-2 text-sm tabular-nums">
                {peaks.map((bucket) => (
                  <li key={`${bucket.weekday}:${bucket.hour}`}>
                    <strong>
                      {weekdays[bucket.weekday - 1]} {stamp(bucket.hour)}–
                      {stamp(bucket.hour + 3)}
                    </strong>
                    {" · "}
                    {number.format(bucket.active ?? 0)} median active accounts
                    over {bucket.occurrences} covered dates
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-text-secondary text-sm">
                There are too few covered observations to suggest a recurring
                peak.
              </p>
            )}
          </section>
          <section className="@container space-y-3">
            <h2 className="text-h3">
              {postingOnly
                ? "Posting by weekday and time"
                : "Public activity by weekday and time"}
            </h2>
            <p className="text-text-secondary text-sm">
              Recorded values from unconfirmed dates are marked below. A dash
              indicates missing or withheld evidence.
            </p>
            <div
              className="border-border overflow-x-auto rounded-lg border"
              role="region"
              aria-label="Follower activity by time"
            >
              <table className="w-full text-center text-xs tabular-nums">
                <thead>
                  <tr className="bg-surface-hover">
                    <th scope="col" className="p-2 text-left">
                      Day
                    </th>
                    {hours.map((hour) => (
                      <th key={hour} scope="col" className="p-2">
                        {stamp(hour)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {weekdays.map((label, index) => (
                    <tr key={label} className="border-border border-t">
                      <th className="p-2 text-left" scope="row">
                        {label}
                      </th>
                      {hours.map((hour) => {
                        const bucket = data.buckets.find(
                          (row) =>
                            row.weekday === index + 1 && row.hour === hour
                        );
                        const active = bucket?.active ?? null;
                        const covered = bucket?.status === "covered";
                        return (
                          <td
                            key={hour}
                            className={cn(
                              "border-border border-l p-2",
                              active !== null && active > 0 && "bg-brand/8",
                              covered &&
                                active !== null &&
                                max > 0 &&
                                active >= max * 0.6 &&
                                "bg-brand/20"
                            )}
                          >
                            {active === null ? (
                              <>
                                <span aria-hidden>—</span>
                                <span className="sr-only">
                                  {bucket?.status === "suppressed"
                                    ? "Withheld"
                                    : "Unavailable"}
                                </span>
                              </>
                            ) : (
                              <>
                                {number.format(active)}
                                {!covered ? (
                                  <>
                                    <span aria-hidden>*</span>
                                    <span className="sr-only">
                                      {" "}
                                      recorded, coverage unconfirmed
                                    </span>
                                  </>
                                ) : null}
                              </>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-text-secondary text-xs">
              * Recorded activity where coverage is unconfirmed.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
