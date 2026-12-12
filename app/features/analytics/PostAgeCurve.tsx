import { Link } from "react-router";

import { Button } from "~/components/ui/button";

import type { Milestone, MilestoneMetric } from "./milestones";
import { ageLabel, postAgeRows, type PostAgeComparison } from "./post-age";
import { PostAgePlot } from "./PostAgePlot";

const count = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function PostAgeCurve({
  curve,
  checkpoints,
  metric,
  requestedHorizon,
  rangeLink,
}: {
  curve: PostAgeComparison | null;
  checkpoints: Milestone[];
  metric: MilestoneMetric;
  requestedHorizon: 48 | 720 | null;
  rangeLink: (horizon: 48 | 720) => string;
}) {
  const horizon =
    requestedHorizon ??
    (curve && (curve.series.points.at(-1)?.hour ?? 0) <= 48 ? 48 : 720);
  const rows = postAgeRows(curve, checkpoints, metric, horizon);
  const latest = rows.findLast((row) => row.value !== null);
  const hasCohort = rows.some((row) => row.typical !== null);
  const checkedAt = curve?.series.captured_at;
  const article =
    (curve?.series.format ?? checkpoints[0]?.format) === "article";
  if (!curve && checkpoints.length === 0) return null;

  return (
    <div
      id="post-age-curve"
      className="border-border min-w-0 scroll-mt-24 space-y-3 border-y py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-medium">
          {article ? "Engagement by revision age" : "Engagement by post age"}
        </h4>
        <div
          className="flex gap-2"
          role="group"
          aria-label="Post age chart range"
        >
          <Button
            asChild
            size="sm"
            variant={horizon === 48 ? "default" : "outline"}
            className="min-h-11"
          >
            <Link
              to={rangeLink(48)}
              aria-current={horizon === 48 ? "true" : undefined}
            >
              First 48 hours
            </Link>
          </Button>
          <Button
            asChild
            size="sm"
            variant={horizon === 720 ? "default" : "outline"}
            className="min-h-11"
          >
            <Link
              to={rangeLink(720)}
              aria-current={horizon === 720 ? "true" : undefined}
            >
              First 30 days
            </Link>
          </Button>
        </div>
      </div>
      {latest && latest.value !== null ? (
        <>
          <p className="text-sm" aria-live="polite">
            {count.format(latest.value)} {metric} by {ageLabel(latest.hour)}
            {latest.covered ? "" : " · indexed observations"}
          </p>
          <PostAgePlot rows={rows} horizon={horizon} unit={metric} />
          {hasCohort ? (
            <ul className="text-muted flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <li>
                <span
                  aria-hidden
                  className="bg-brand-strong mr-1 inline-block h-0.5 w-4 align-middle"
                />
                This note
              </li>
              <li>
                <span
                  aria-hidden
                  className="border-text-secondary mr-1 inline-block w-4 border-t-2 border-dashed align-middle"
                />
                Earlier-note median
              </li>
              <li>
                <span
                  aria-hidden
                  className="bg-brand/20 mr-1 inline-block h-2 w-4 align-middle"
                />
                Middle half
              </li>
            </ul>
          ) : null}
          <p className="text-muted text-xs">
            NostrMash counts since publication. Gaps mark unavailable
            measurements.
            {checkedAt
              ? ` Captured ${new Date(checkedAt).toISOString().slice(0, 16).replace("T", " ")} UTC.`
              : ""}
          </p>
          <CorrectionTime at={curve?.series.corrected_at} label="Curve" />
          {!hasCohort && curve?.peers.length ? (
            <p className="text-muted text-xs">
              A comparison needs confirmed coverage for this note and at least
              10 earlier notes at the same age.
            </p>
          ) : null}
          <details>
            <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center text-sm font-medium">
              View exact values
            </summary>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm tabular-nums">
                <thead>
                  <tr className="border-border border-b">
                    <th scope="col" className="pr-2">
                      Post age
                    </th>
                    <th scope="col" className="px-2">
                      {article ? "This article revision" : "This note"}
                    </th>
                    {hasCohort ? (
                      <th scope="col" className="px-2">
                        Typical (sample)
                      </th>
                    ) : null}
                    <th scope="col" className="pl-2">
                      Coverage
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {rows.map((row) => (
                    <tr key={row.hour}>
                      <th scope="row" className="py-1 pr-2 font-normal">
                        {ageLabel(row.hour)}
                      </th>
                      <td className="px-2">
                        {row.value === null ? "—" : count.format(row.value)}
                      </td>
                      {hasCohort ? (
                        <td className="px-2">
                          {row.typical === null
                            ? "—"
                            : `${count.format(row.typical)} (${row.peerCount})`}
                        </td>
                      ) : null}
                      <td className="pl-2">
                        {row.covered
                          ? "Covered"
                          : row.value === null
                            ? "Unavailable"
                            : "Observed"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {hasCohort && curve?.peers.length ? (
            <details>
              <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center text-sm font-medium">
                See earlier notes in this format
              </summary>
              <p className="text-muted text-xs">
                The comparison uses covered measurements from at least 10 notes
                at each age.
              </p>
              <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                {curve.peers.map((peer) => (
                  <li key={peer.id}>
                    <a
                      className="text-link focus-ring"
                      href={`https://nostrmash.com/notes/${peer.id}`}
                    >
                      {new Date(peer.created_at * 1000)
                        .toISOString()
                        .slice(0, 10)}{" "}
                      · {peer.id.slice(0, 8)}
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : (
        <p className="text-muted text-sm" aria-live="polite">
          No NostrMash measurement is available in this range yet.
        </p>
      )}
    </div>
  );
}

export function CorrectionTime({
  at,
  label,
}: {
  at: string | undefined;
  label: "Checkpoint" | "Curve";
}) {
  if (!at) return null;
  return (
    <p className="text-muted text-xs">
      {label} corrected{" "}
      <time dateTime={at}>
        {new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC
      </time>
    </p>
  );
}
