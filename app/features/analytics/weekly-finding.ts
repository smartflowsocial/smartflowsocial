import { z } from "zod";

import {
  selectWeeklyInsight,
  WEEKLY_RULE_VERSION,
  type Activity,
  type Focus,
} from "./weekly-review";

const candidate = z.string().regex(/^(?:[0-9a-f]{64}|support)$/);
const storedDecision = z.object({
  revision: z.string().regex(/^[0-9a-f]{64}$/),
  rule: z.int().positive(),
  focus: z.enum(["highlights", "conversations", "support"]),
  ranked: z.array(candidate).max(1001),
  recency: candidate.nullable(),
  reason: z.enum(["focus", "days", "recent", "tie", "eligible", "none"]),
  hasHidden: z.boolean(),
});

export type FindingDecision = z.infer<typeof storedDecision>;

export type FindingApproach = "goal" | "recency";

export function weeklyFindingComparison(
  decision: FindingDecision,
  activities: Activity[],
  shownFirst: FindingApproach
) {
  const [goal] = decision.ranked;
  const { recency } = decision;
  if (!goal || !recency || recency === goal) return null;
  const first = activities.find((item) => item.id === goal);
  const recent = activities.find((item) => item.id === recency);
  if (!first || !recent) return null;
  return shownFirst === "goal" ? [first, recent] : [recent, first];
}

export function previousWeeklyFinding(
  rows: Array<{
    id: string;
    endAt: Date;
    timezone: string;
    revision: string;
    findingDecision: unknown;
  }>
) {
  for (const row of rows) {
    const saved = storedDecision.safeParse(row.findingDecision).data;
    const lead = saved?.ranked[0];
    if (lead && saved.revision === row.revision) {
      return {
        id: row.id,
        endAt: row.endAt,
        timezone: row.timezone,
        family: lead === "support" ? "support" : "conversations",
      } as const;
    }
  }
  return null;
}

function selectionReason(
  focus: Focus,
  lead: Activity | undefined,
  second: Activity | undefined
): FindingDecision["reason"] {
  if (!lead) return "none";
  if (lead.family === focus && second?.family !== focus) return "focus";
  if (!second) return "eligible";
  if (Math.min(lead.activeDays, 3) > Math.min(second.activeDays, 3))
    return "days";
  return lead.latest > second.latest ? "recent" : "tie";
}

export function chooseWeeklyFinding(
  revision: string,
  focus: Focus,
  activities: Activity[],
  dismissed: string[],
  allow: Parameters<typeof selectWeeklyInsight>[3]
) {
  const { ranked, recency } = selectWeeklyInsight(
    activities,
    focus,
    dismissed,
    allow
  );
  const [lead, second] = ranked;
  const decision: FindingDecision = {
    revision,
    rule: WEEKLY_RULE_VERSION,
    focus,
    ranked: ranked.map((item) => item.id),
    recency,
    reason: selectionReason(focus, lead, second),
    hasHidden: dismissed.length > 0,
  };
  return { decision, lead: lead ?? null };
}

export function replayWeeklyFinding(
  value: unknown,
  revision: string,
  activities: Activity[]
) {
  const decision = storedDecision.safeParse(value).data;
  if (decision?.revision !== revision) return null;
  const byId = new Map(activities.map((item) => [item.id, item]));
  if (
    decision.ranked.some((id) => !byId.has(id)) ||
    new Set(decision.ranked).size !== decision.ranked.length ||
    (decision.ranked.length === 0) !== (decision.recency === null) ||
    (decision.recency && !decision.ranked.includes(decision.recency))
  )
    return null;
  const leadId = decision.ranked[0];
  return { decision, lead: leadId ? (byId.get(leadId) ?? null) : null };
}

export function sameFinding(
  a: FindingDecision | undefined,
  b: FindingDecision
) {
  return (
    a?.revision === b.revision &&
    a.rule === b.rule &&
    a.focus === b.focus &&
    a.reason === b.reason &&
    a.recency === b.recency &&
    a.hasHidden === b.hasHidden &&
    a.ranked.length === b.ranked.length &&
    a.ranked.every((id, index) => id === b.ranked[index])
  );
}
