import { performanceValue, type PerformanceMetric } from "./weekly-performance";
import type { WeeklyPerformanceView } from "./weekly-performance.server";
import type { Focus, ReviewWindow } from "./weekly-review";

export const overviewMetricNames = {
  posts: "Notes published",
  interactions: "Interactions",
  reactions: "Reactions",
  replies: "Direct replies",
  reposts: "Reposts",
  sats: "Sats received",
} as const;

export type OverviewMetric = keyof typeof overviewMetricNames;
type Value = number | null;
const number = new Intl.NumberFormat();
const engagementFloors = {
  interactions: 10,
  reactions: 10,
  replies: 5,
  reposts: 5,
} as const;

interface Finding {
  metric: OverviewMetric;
  title: string;
  detail: string;
  action?: { label: string; to: string };
}

function verifiedChange(
  data: WeeklyPerformanceView,
  goal: Focus
): Finding | null {
  if (!data?.previous) return null;
  const previous = data.previous;
  const keys = Object.keys(engagementFloors) as Array<
    keyof typeof engagementFloors
  >;
  const candidates = keys.flatMap((metric) => {
    const current = performanceValue(data.days, metric);
    const prior = performanceValue(previous, metric);
    if (
      !current.covered ||
      !prior.covered ||
      current.value === null ||
      prior.value === null
    )
      return [];
    const delta = current.value - prior.value;
    const floor = engagementFloors[metric];
    if (
      Math.abs(delta) < floor ||
      (prior.value !== 0 && Math.abs(delta) < prior.value * 0.25)
    )
      return [];
    return [
      {
        metric,
        current: current.value,
        prior: prior.value,
        delta,
        strength: Math.abs(delta) / floor,
      },
    ];
  });
  const result = candidates
    .filter((entry) => goal !== "conversations" || entry.metric === "replies")
    .filter(
      (entry) =>
        goal !== "distribution" ||
        entry.metric === "reposts" ||
        entry.metric === "reactions"
    )
    .sort((a, b) => b.strength - a.strength)[0];
  return result
    ? {
        metric: result.metric,
        title: `${overviewMetricNames[result.metric]} ${result.delta > 0 ? "rose" : "fell"} by ${number.format(Math.abs(result.delta))}`,
        detail: `${number.format(result.prior)} in the previous week and ${number.format(result.current)} this week, with comparable coverage.`,
      }
    : null;
}

function measuredDay(
  metric: OverviewMetric,
  values: Value[],
  window: ReviewWindow,
  covered: boolean
): Finding | null {
  const peak = Math.max(0, ...values.map((value) => value ?? 0));
  if (!peak) return null;
  const matched = values.reduce<string[]>((days, value, index) => {
    const day = window.days[index];
    if (value === peak && day) days.push(day.label);
    return days;
  }, []);
  const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const [first, ...others] = matched;
  if (!first) return null;
  const title =
    others.length === 0
      ? `${first} led with ${number.format(peak)} ${overviewMetricNames[metric].toLowerCase()}`
      : `${matched.length} days shared the lead for ${overviewMetricNames[metric].toLowerCase()}`;
  return {
    metric,
    title,
    detail:
      matched.length === 1
        ? `${number.format(peak)} of ${number.format(total)} ${covered ? "measured" : "recorded"} this week.`
        : `${number.format(peak)} per leading day. ${number.format(total)} ${covered ? "measured" : "recorded"} across the week.`,
  };
}

export function selectOverviewFinding({
  data,
  window,
  goal,
  paid,
  replies,
  support,
  repeatAccounts,
}: {
  data: WeeklyPerformanceView;
  window: ReviewWindow;
  goal: Focus;
  paid: boolean;
  replies: { days?: Value[] | null; covered: boolean };
  support: { days?: Value[] | null; covered: boolean };
  repeatAccounts?: { active: number; regular: number | null } | null;
}): Finding | null {
  const change = goal === "support" ? null : verifiedChange(data, goal);
  if (change) return change;

  if (goal === "support") {
    const supportDay = measuredDay(
      "sats",
      support.days ?? [],
      window,
      support.covered
    );
    if (supportDay) return supportDay;
  }
  if (
    repeatAccounts?.regular &&
    paid &&
    (goal === "highlights" || goal === "conversations")
  ) {
    return {
      metric: "replies",
      title: `${number.format(repeatAccounts.regular)} accounts replied across posts and days`,
      detail: `They replied across multiple posts and days, out of ${number.format(repeatAccounts.active)} recorded replying accounts this week.`,
      action: {
        label: "Inspect audience participation",
        to: "/dashboard/analytics?view=audience",
      },
    };
  }
  const goalMetrics: Record<Focus, PerformanceMetric[]> = {
    highlights: ["interactions", "replies", "reposts"],
    conversations: ["replies", "interactions", "reposts"],
    distribution: ["reposts", "reactions", "interactions"],
    support: ["interactions", "replies", "reposts"],
  };
  const metrics = goalMetrics[goal];
  for (const metric of metrics) {
    if (!data) break;
    const day = measuredDay(
      metric,
      data.days.map((row) => row[metric]),
      window,
      performanceValue(data.days, metric).covered
    );
    if (day) return day;
  }
  return (
    measuredDay("replies", replies.days ?? [], window, replies.covered) ??
    measuredDay("sats", support.days ?? [], window, support.covered)
  );
}
