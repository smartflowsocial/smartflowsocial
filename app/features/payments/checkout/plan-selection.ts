const recurringPlanIds = ["starter", "creator", "pro"] as const;
const recurringCadences = [
  "monthly",
  "3-months",
  "6-months",
  "yearly",
] as const;

type RecurringPlanId = (typeof recurringPlanIds)[number];
type RecurringCadence = (typeof recurringCadences)[number];

export type PlanSelection =
  | { planId: RecurringPlanId; cadence: RecurringCadence }
  | { planId: "founder"; cadence: "once" };

export function parsePlanSelection(
  query: URLSearchParams
): PlanSelection | null {
  if (query.getAll("plan").length !== 1 || query.getAll("cadence").length !== 1)
    return null;
  const planId = recurringPlanIds.find((id) => id === query.get("plan"));
  const cadence = recurringCadences.find((id) => id === query.get("cadence"));
  if (planId && cadence) return { planId, cadence };
  if (query.get("plan") === "founder" && query.get("cadence") === "once") {
    return { planId: "founder", cadence: "once" };
  }
  return null;
}

export function planReviewPath(
  selection: PlanSelection,
  path = "/plans"
): string {
  return `${path}?${new URLSearchParams({ plan: selection.planId, cadence: selection.cadence })}`;
}
