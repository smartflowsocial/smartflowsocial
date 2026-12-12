import { ArrowLeft } from "lucide-react";

import { PageHeader } from "~/components/layout/PageHeader";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type { MetricDictionary } from "./metric-dictionary.server";

const groups = [
  {
    id: "weekly",
    label: "Activity in a selected window",
    basis: "activity window",
  },
  {
    id: "lifetime",
    label: "Lifetime note and thread totals",
    basis: "lifetime",
  },
] as const;

export const metricGuideUrl = "/dashboard/analytics?view=metric-definitions";

export function AnalyticsMetricGuide({
  dictionary,
}: {
  dictionary: MetricDictionary | null;
}) {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6">
      <AnalyticsLink
        to="/dashboard/analytics"
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Analytics
      </AnalyticsLink>
      <PageHeader title="How Analytics counts" />
      {dictionary ? (
        <>
          <div className="border-border bg-surface-raised space-y-2 rounded-xl border p-4 sm:p-5">
            <p className="text-muted text-xs">
              NostrMash · Definitions v{dictionary.version}
            </p>
            <p className="text-sm leading-6">{dictionary.notes}</p>
          </div>
          <nav
            className="flex flex-wrap gap-x-4"
            aria-label="Metric categories"
          >
            {groups.map(({ id, label }) => (
              <a
                className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
                key={id}
                href={`#${id}`}
              >
                {label}
              </a>
            ))}
          </nav>
          {groups.map(({ id, label, basis }) => (
            <section id={id} key={id} className="scroll-mt-24 space-y-3">
              <h2 className="text-h2">{label}</h2>
              <dl className="border-border bg-surface divide-border divide-y rounded-xl border">
                {dictionary.metrics
                  .filter((metric) => metric.time_basis === basis)
                  .map((metric) => (
                    <div
                      key={metric.id}
                      id={metric.id}
                      className="scroll-mt-24 space-y-1 px-4 py-3 sm:px-5"
                    >
                      <dt className="font-medium">{metric.label}</dt>
                      <dd className="text-muted text-xs">
                        {metric.subject} · {metric.unit}
                      </dd>
                      <dd className="text-sm leading-6">{metric.definition}</dd>
                      <dd className="text-muted text-sm leading-6">
                        {metric.policy}
                      </dd>
                    </div>
                  ))}
              </dl>
            </section>
          ))}
        </>
      ) : (
        <p role="status" className="text-muted text-sm">
          The NostrMash metric guide is temporarily unavailable.
        </p>
      )}
    </div>
  );
}
