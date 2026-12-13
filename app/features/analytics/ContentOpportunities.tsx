import { ArrowRight, Repeat2 } from "lucide-react";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type { ContentOpportunity } from "./data/content-opportunities.server";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

export function ContentOpportunities({
  items,
  timezone,
}: {
  items: ContentOpportunity[];
  timezone: string;
}) {
  if (!items.length) return null;
  const date = new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    dateStyle: "medium",
  });
  return (
    <section className="space-y-3" aria-labelledby="analytics-opportunities">
      <h2 className="text-h3" id="analytics-opportunities">
        Content Opportunities
      </h2>
      <ul className="grid gap-3 md:grid-cols-3">
        {items.map((item) => (
          <li
            key={item.eventId}
            className="border-border bg-surface min-w-0 space-y-2 rounded-xl border p-4"
          >
            <p className="text-brand-text flex items-center gap-1 text-sm font-medium">
              <Repeat2 size={16} aria-hidden /> Ready to revisit
            </p>
            <h3 className="line-clamp-2 font-medium">
              {item.preview.caption || item.preview.label}
            </h3>
            <p className="text-text-secondary text-sm">
              {number.format(item.reposts)} first-day reposts. Similar posts
              typically received {number.format(item.median)} across{" "}
              {number.format(item.peers)} measured posts.
            </p>
            <p className="text-text-secondary text-xs">
              {item.lastUsed
                ? `Last reused ${date.format(Date.parse(item.lastUsed))}`
                : `Published ${date.format(Date.parse(item.publishedAt))} · no reuse on record`}
            </p>
            <AnalyticsLink
              className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
              to={`/dashboard/analytics?view=content&event=${item.eventId}&compareAge=24&compareMetric=reposts`}
              restoreFocusOnBack={`overview-opportunity-${item.eventId}`}
            >
              Review post <ArrowRight size={14} aria-hidden />
            </AnalyticsLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
