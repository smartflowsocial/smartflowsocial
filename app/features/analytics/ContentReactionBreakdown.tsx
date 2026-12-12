import type { PostAnalyticsPageData } from "./load-post-analytics.server";

type Breakdown = NonNullable<PostAnalyticsPageData["history"]>["reactions"];
type Reaction = NonNullable<Breakdown>["rows"][number];
const count = new Intl.NumberFormat("en");
const labels: ReadonlyMap<string, string> = new Map([
  ["+", "Positive (+)"],
  ["-", "Negative (−)"],
  ["other", "Other"],
]);

function ReactionRows({ rows, total }: { rows: Reaction[]; total: number }) {
  return (
    <dl className="divide-border divide-y">
      {rows.map(({ content, count: amount }) => (
        <div
          className="grid grid-cols-[minmax(0,1fr)_minmax(5rem,42%)] items-center gap-x-3 py-2"
          key={content}
        >
          <dt className="text-sm wrap-anywhere">
            <bdi>{labels.get(content) ?? content}</bdi>
          </dt>
          <dd className="flex flex-wrap-reverse items-center justify-between gap-3 text-sm tabular-nums">
            <div
              className="bg-surface-hover h-2 min-w-6 flex-1 rounded-full"
              aria-hidden="true"
            >
              <div
                className="bg-chart-2 h-full rounded-full"
                style={{ width: `${(amount / total) * 100}%` }}
              />
            </div>
            <span
              className="ml-auto max-w-full text-right wrap-anywhere"
              style={{ width: `${count.format(total).length}ch` }}
            >
              {count.format(amount)}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ContentReactionBreakdown({
  data,
  saved,
}: {
  data: Breakdown;
  saved: number | null;
}) {
  return (
    <section
      className="border-border bg-surface min-w-0 space-y-3 rounded-xl border p-4"
      aria-labelledby="analytics-reactions-title"
    >
      <div className="space-y-1">
        <h3 className="text-h3" id="analytics-reactions-title">
          Reaction breakdown
        </h3>
        {data ? (
          <p className="text-muted text-xs">
            NostrMash · Checked{" "}
            <time dateTime={data.checkedAt}>
              {data.checkedAt.slice(0, 16).replace("T", " ")} UTC
            </time>
          </p>
        ) : null}
      </div>
      {data ? (
        <>
          <p className="text-sm">
            {data.total === 0
              ? "No indexed reactions."
              : data.total === data.included
                ? `${count.format(data.total)} indexed ${data.total === 1 ? "reaction" : "reactions"}`
                : `Types available for ${count.format(data.included)} of ${count.format(data.total)} indexed reactions.`}
          </p>
          {saved !== null && saved !== data.total ? (
            <p className="text-muted text-sm">
              The saved snapshot recorded {count.format(saved)}{" "}
              {saved === 1 ? "reaction" : "reactions"}.
            </p>
          ) : null}
          {data.rows.length > 0 ? (
            <ReactionRows rows={data.rows.slice(0, 6)} total={data.total} />
          ) : null}
          {data.rows.length > 6 ? (
            <details>
              <summary className="focus-ring w-fit cursor-pointer py-2 text-sm">
                Show {data.rows.length - 6} more reaction types
              </summary>
              <ReactionRows rows={data.rows.slice(6)} total={data.total} />
            </details>
          ) : null}
        </>
      ) : (
        <p className="text-muted text-sm">
          NostrMash’s reaction breakdown is currently unavailable.
        </p>
      )}
    </section>
  );
}
