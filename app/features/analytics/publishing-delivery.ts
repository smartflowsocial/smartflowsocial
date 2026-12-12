export const deliveryGraceMinutes = 15;
export const deliveryPageSize = 12;
export const deliveryArchiveDelayMs = 86_400_000;

export const deliveryOutcomes = [
  "on-time",
  "late",
  "timing-unavailable",
  "failed",
  "overdue",
  "waiting",
  "held",
] as const;

export type DeliveryOutcome = (typeof deliveryOutcomes)[number];
export type DeliveryCounts = Partial<Record<DeliveryOutcome, number>>;

export interface DeliveryGroup {
  id: string;
  name: string;
  counts: DeliveryCounts;
}

export function deliveryCount(counts: DeliveryCounts) {
  return Object.values(counts).reduce((total, value) => total + value, 0);
}

export function deliveryTotals(groups: DeliveryGroup[]): DeliveryCounts {
  const totals: DeliveryCounts = {};
  for (const { counts } of groups) {
    for (const outcome of deliveryOutcomes) {
      const count = counts[outcome];
      if (count) totals[outcome] = (totals[outcome] ?? 0) + count;
    }
  }
  return totals;
}
