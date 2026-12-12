export const deliveryGraceMinutes = 15;
export const deliveryPageSize = 12;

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
