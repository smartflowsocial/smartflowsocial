import { sameWeeklyRelayScope, type WeeklyProvenance } from "./weekly-coverage";
import type { WeeklyTotals } from "./weekly-review";

export const trendLengths = [2, 4, 6, 12, 26, 52] as const;
export const trendFamilies = {
  replies: "conversations",
  sats: "support",
} as const;
export type TrendMetric = keyof typeof trendFamilies;

interface TrendObservation {
  totals: Pick<WeeklyTotals, "conversations" | "support" | TrendMetric> | null;
  provenance: WeeklyProvenance | null;
}

function summarize(weeks: TrendObservation[], metric: TrendMetric) {
  let total = 0;
  let measuredWeeks = 0;
  let coveredWeeks = 0;
  for (const { totals } of weeks) {
    const value = totals?.[metric];
    if (value == null) continue;
    total += value;
    measuredWeeks++;
    if (totals?.[trendFamilies[metric]] === "covered") coveredWeeks++;
  }
  return { total: measuredWeeks ? total : null, measuredWeeks, coveredWeeks };
}

export function compareWeeklyTrend(
  current: TrendObservation[],
  preceding: TrendObservation[],
  metric: TrendMetric
) {
  const selected = summarize(current, metric);
  const previous = summarize(preceding, metric);
  const definition = current[0]?.provenance?.measurement;
  const comparable =
    current.length === preceding.length &&
    selected.coveredWeeks === current.length &&
    previous.coveredWeeks === preceding.length &&
    definition &&
    [...current, ...preceding].every(({ provenance }) => {
      const measurement = provenance?.measurement;
      return (
        sameWeeklyRelayScope(current[0]?.provenance, provenance) &&
        measurement?.source === definition.source &&
        measurement.projection_version === definition.projection_version &&
        measurement.dictionary_version === definition.dictionary_version
      );
    });
  return {
    selected,
    previous,
    change: comparable ? (selected.total ?? 0) - (previous.total ?? 0) : null,
  };
}
