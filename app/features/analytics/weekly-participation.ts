import { sameWeeklyRelayScope } from "./weekly-coverage";
import type { ReviewWindow, WeeklyEvidence } from "./weekly-review";

export const participationLookbacks = [1, 2, 4] as const;
export type ParticipationLookback = (typeof participationLookbacks)[number];

export function parseParticipationLookback(
  value: string | null
): ParticipationLookback {
  return value === "4" ? 4 : value === "2" ? 2 : 1;
}

export function hasCombinedCoverage(data: WeeklyEvidence) {
  return (
    data.support_public_attribution === true &&
    data.conversations.status === "covered" &&
    data.support.status === "covered"
  );
}

function publicInteractions(evidence: WeeklyEvidence) {
  return [
    ...evidence.conversations.items.map(({ actor, at }) => ({ actor, at })),
    ...evidence.support.items.flatMap(({ public_sender, at }) =>
      public_sender ? [{ actor: public_sender, at }] : []
    ),
  ].filter(({ actor }) => actor !== evidence.pubkey);
}

export function weeklyParticipation(
  data: WeeklyEvidence,
  window: ReviewWindow
) {
  if (
    data.support_public_attribution !== true ||
    data.support.count === null ||
    data.conversations.count === null
  )
    return null;

  const active = new Set<string>();
  const byDay = window.days.map(() => new Set<string>());
  for (const { actor, at } of publicInteractions(data)) {
    active.add(actor);
    const index = window.days.findLastIndex((day) => day.startsAt <= at);
    byDay[index]?.add(actor);
  }
  return {
    active,
    daily: byDay.map((day) => day.size),
    covered: hasCombinedCoverage(data),
  };
}

export function compareWeeklyParticipation(
  current: ReturnType<typeof weeklyParticipation>,
  evidence: WeeklyEvidence,
  previous: Array<WeeklyEvidence | null>,
  lookback: ParticipationLookback
) {
  if (!current?.covered || previous.length < lookback) return null;
  const revisions = [evidence.revision];
  const earlier = new Set<string>();
  for (const week of previous.slice(0, lookback)) {
    if (
      week?.pubkey !== evidence.pubkey ||
      !hasCombinedCoverage(week) ||
      !sameWeeklyRelayScope(evidence.provenance, week.provenance)
    )
      return null;
    revisions.push(week.revision);
    for (const { actor } of publicInteractions(week)) earlier.add(actor);
  }
  const active = current.active.size;
  const returning = [...current.active].filter((actor) =>
    earlier.has(actor)
  ).length;
  const firstObserved = active - returning;
  const visible = (count: number) => count === 0 || count >= 5;
  const reveal = visible(returning) && visible(firstObserved);
  return {
    active,
    daily: current.daily,
    returning: reveal ? returning : null,
    firstObserved: reveal ? firstObserved : null,
    revisions,
  };
}
