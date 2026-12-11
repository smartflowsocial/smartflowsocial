import { ArrowLeft } from "lucide-react";
import { lazy, Suspense } from "react";
import { Form, Link } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import type { NoteComparisonView } from "./compare-notes.server";
import { milestoneMetrics } from "./milestones";
import { ageLabel } from "./post-age";

const PostAgeChart = lazy(() => import("./PostAgeChart"));
const field =
  "border-border bg-surface focus-ring block min-h-11 w-full min-w-0 rounded-lg border px-3 text-sm";
const count = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function NotePicker({
  notes,
  name,
  value,
}: {
  notes: NoteComparisonView["notes"];
  name: "left" | "right";
  value: string;
}) {
  return (
    <label className="min-w-0 text-sm">
      {name === "left" ? "First note" : "Second note"}
      <select className={field} name={name} defaultValue={value} required>
        <option value="">Choose a note</option>
        {notes.map((note) => (
          <option value={note.id} key={note.id}>
            {note.date ? `${date.format(new Date(note.date))} · ` : ""}
            {note.caption}
          </option>
        ))}
      </select>
    </label>
  );
}

const valueLabel = (value: number | null, covered: boolean) =>
  value === null
    ? "—"
    : `${count.format(value)}${covered ? "" : " · observed"}`;

function Comparison({
  data,
  rows,
}: {
  data: NoteComparisonView;
  rows: NonNullable<NoteComparisonView["comparison"]>;
}) {
  const shared = rows.findLast(
    (row) => row.value !== null && row.second !== null
  );
  const observed = rows.some(
    (row) =>
      (row.value !== null && !row.covered) ||
      (row.second !== null && !row.secondCovered)
  );
  return (
    <section className="border-border bg-surface min-w-0 space-y-4 rounded-xl border p-4 sm:p-5">
      <h2 className="text-h3">
        {data.metric[0]?.toUpperCase()}
        {data.metric.slice(1)} by post age
      </h2>
      {shared ? (
        <>
          <p className="text-muted text-sm">
            Most recent measurement for both notes · {ageLabel(shared.hour)}
          </p>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {(
              [
                ["First note", shared.value, shared.covered],
                ["Second note", shared.second, shared.secondCovered],
              ] as const
            ).map(([label, amount, covered]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className="text-h3 tabular-nums">
                  {valueLabel(amount, covered)}
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="text-muted text-sm">
          The notes have no shared measurement at the same age in this range.
        </p>
      )}
      {rows.some((row) => row.value !== null || row.second !== null) ? (
        <Suspense
          fallback={
            <div className="text-muted h-56 text-sm sm:h-64">
              Loading chart…
            </div>
          }
        >
          <PostAgeChart
            rows={rows}
            horizon={data.horizon}
            unit={data.metric}
            compare
          />
        </Suspense>
      ) : null}
      <div className="text-muted flex flex-wrap gap-4 text-xs">
        <span>
          <span
            className="bg-brand-strong mr-1 inline-block h-0.5 w-4 align-middle"
            aria-hidden
          />
          First note
        </span>
        <span>
          <span
            className="border-chart-2 mr-1 inline-block w-4 border-t-2 border-dashed align-middle"
            aria-hidden
          />
          Second note
        </span>
      </div>
      <p className="text-muted text-xs">
        NostrMash counts since publication. Gaps mark unavailable measurements.
        {observed ? " Observed counts may be incomplete." : ""}
      </p>
      <details>
        <summary className="focus-ring flex min-h-11 cursor-pointer items-center text-sm font-medium">
          View exact values
        </summary>
        <table className="w-full text-left text-sm tabular-nums">
          <thead className="border-border border-b">
            <tr>
              <th scope="col">Post age</th>
              <th scope="col">First note</th>
              <th scope="col">Second note</th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {rows.map((row) => (
              <tr key={row.hour}>
                <th scope="row" className="py-1 font-normal">
                  {ageLabel(row.hour)}
                </th>
                <td>{valueLabel(row.value, row.covered)}</td>
                <td>{valueLabel(row.second, row.secondCovered)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

export function AnalyticsComparePage({ data }: { data: NoteComparisonView }) {
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <Link
        to={`/dashboard/analytics?view=content${data.left ? `&event=${data.left}` : ""}`}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Content analytics
      </Link>
      <PageHeader
        title="Compare two notes"
        subtitle="See how two notes earned engagement at the same time after publication."
      />
      {data.notes.length >= 2 ? (
        <>
          <Form
            method="get"
            className="grid min-w-0 gap-3 sm:grid-cols-2"
            key={`${data.left}/${data.right}/${data.metric}/${data.horizon}`}
          >
            <input type="hidden" name="view" value="compare" />
            <NotePicker notes={data.notes} name="left" value={data.left} />
            <NotePicker notes={data.notes} name="right" value={data.right} />
            <label className="min-w-0 text-sm">
              Metric
              <select
                className={field}
                name="metric"
                defaultValue={data.metric}
              >
                {milestoneMetrics.map((metric) => (
                  <option key={metric} value={metric}>
                    {metric[0]?.toUpperCase()}
                    {metric.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 text-sm">
              Age range
              <select
                className={field}
                name="range"
                defaultValue={data.horizon === 720 ? "30d" : "48h"}
              >
                <option value="48h">First 48 hours</option>
                <option value="30d">First 30 days</option>
              </select>
            </label>
            <Button className="min-h-11 w-fit" type="submit">
              Compare notes
            </Button>
          </Form>
          {data.error ? (
            <p role="alert" className="text-muted text-sm">
              {data.error}
            </p>
          ) : null}
          {data.comparison ? (
            <Comparison data={data} rows={data.comparison} />
          ) : null}
        </>
      ) : (
        <p className="text-muted text-sm">
          Add at least two indexed notes to compare them here.
        </p>
      )}
    </div>
  );
}
