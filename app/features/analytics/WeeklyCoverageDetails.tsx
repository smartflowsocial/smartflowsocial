import { Info } from "lucide-react";

import { metricGuideUrl } from "./AnalyticsMetricGuide";
import { AnalyticsLink } from "./AnalyticsNavigation";
import type { WeeklyProvenance } from "./weekly-coverage";
import type { WeeklyTotals } from "./weekly-review";

const reasons = {
  indexed_scope_confirmed: "Confirmed for NostrMash’s indexed scope.",
  coverage_unconfirmed: "Index coverage is unconfirmed for this week.",
  projection_pending: "NostrMash still has projection work for this week.",
  outside_retention: "This week starts before the retained evidence window.",
  evidence_limit: "This week exceeds the indexed evidence limit.",
};
const labels = {
  covered: "Covered",
  observed: "Observed",
  pending: "Pending",
  limited: "Evidence limit",
};
const fallback = {
  covered: reasons.indexed_scope_confirmed,
  observed: reasons.coverage_unconfirmed,
  pending: "Waiting for a confirmed weekly measurement.",
  limited: reasons.evidence_limit,
};

function utc(instant: string | number) {
  return `${new Date(instant).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function WeeklyCoverageDetails({
  totals,
  provenance,
}: {
  totals: Pick<WeeklyTotals, "conversations" | "support"> | null;
  provenance: WeeklyProvenance | null;
}) {
  const scope = provenance?.coverage.scope_relays;
  return (
    <details className="border-border bg-surface min-w-0 rounded-xl border px-4">
      <summary className="focus-ring flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm font-medium">
        <Info size={16} aria-hidden /> Data coverage
      </summary>
      <div className="border-border space-y-3 border-t py-3">
        {totals ? (
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {(["conversations", "support"] as const).map((family) => {
              const status = totals[family];
              const reason = provenance?.coverage[`${family}_reason`];
              return (
                <div key={family} className="min-w-0">
                  <dt className="font-medium">
                    {family === "conversations"
                      ? "Direct replies"
                      : "Zap receipts and sats"}
                  </dt>
                  <dd className="text-muted">
                    {labels[status]} ·{" "}
                    {reason ? reasons[reason] : fallback[status]}
                  </dd>
                </div>
              );
            })}
          </dl>
        ) : (
          <p className="text-muted text-sm">
            Waiting for the first weekly measurement.
          </p>
        )}
        {provenance ? (
          <dl className="text-muted flex flex-wrap gap-x-4 gap-y-2 text-xs">
            <div>
              <dt className="font-medium">NostrMash measured</dt>
              <dd>{utc(provenance.measured_at)}</dd>
            </div>
            <div>
              <dt className="font-medium">Raw history retained from</dt>
              <dd>{utc(provenance.coverage.retained_from * 1000)}</dd>
            </div>
            <div>
              <dt className="font-medium">Projection</dt>
              <dd>{provenance.measurement.projection_version}</dd>
            </div>
          </dl>
        ) : null}
        {scope?.length ? (
          <div className="space-y-1 text-xs">
            <p className="font-medium">Verified relay scope</p>
            <ul className="text-muted list-inside list-disc wrap-anywhere">
              {scope.map((relay) => (
                <li key={relay}>{relay}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <AnalyticsLink
          to={`${metricGuideUrl}#weekly`}
          className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
        >
          How weekly metrics are counted
        </AnalyticsLink>
      </div>
    </details>
  );
}
