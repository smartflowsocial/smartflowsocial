import {
  milestoneMetrics,
  quantile,
  type Milestone,
  type MilestoneMetric,
} from "./milestones";

export type PostAgePoint = Record<MilestoneMetric, number> & {
  hour: number;
  covered: boolean;
};

export interface PostAgeSeries {
  id: string;
  created_at: number;
  format: string;
  captured_at: string | null;
  corrected_at?: string;
  points: PostAgePoint[];
}

export interface PostAgeComparison {
  series: PostAgeSeries;
  peers: PostAgeSeries[];
}

const hourly = Array.from({ length: 48 }, (_, index) => index + 1);
const daily = Array.from({ length: 28 }, (_, index) => (index + 3) * 24);

export function ageLabel(hour: number) {
  if (hour < 24) return `${hour} ${hour === 1 ? "hour" : "hours"}`;
  if (hour % 24 === 0) return `${hour / 24} ${hour === 24 ? "day" : "days"}`;
  return `${hour} hours`;
}

export const isPostAgeCheckpoint = (hour: number) =>
  Number.isInteger(hour) &&
  ((hour >= 1 && hour <= 48) || (hour >= 72 && hour <= 720 && hour % 24 === 0));

const fixedAges = [1, 24, 168] as const;

export function latestAgeCheckpoints(
  checkpoints: Milestone[],
  series: PostAgeSeries | undefined
) {
  if (!series?.captured_at) return checkpoints;
  const capturedAt = series.captured_at;
  const current = new Map(
    checkpoints
      .filter((point) => point.id === series.id)
      .map((point) => [point.hours, point])
  );
  for (const hours of fixedAges) {
    const point = series.points.find((point) => point.hour === hours);
    const previous = current.get(hours);
    if (
      !point ||
      (previous && Date.parse(previous.captured_at) >= Date.parse(capturedAt))
    )
      continue;
    const revised =
      previous &&
      milestoneMetrics.some((metric) => previous[metric] !== point[metric]);
    current.set(hours, {
      ...point,
      id: series.id,
      created_at: series.created_at,
      format: series.format,
      hours,
      captured_at: capturedAt,
      corrected_at: revised
        ? (series.corrected_at ?? previous.corrected_at)
        : previous?.corrected_at,
    });
  }
  return [
    ...checkpoints.filter((point) => point.id !== series.id),
    ...current.values(),
  ];
}

export function postAgeRows(
  curve: PostAgeComparison | null,
  capturedCheckpoints: Milestone[],
  metric: MilestoneMetric,
  horizon: 48 | 720
) {
  const selected = new Map<number, PostAgePoint>(
    (curve?.series.points ?? []).map((point) => [point.hour, point])
  );
  const capturedAt = curve?.series.captured_at;
  for (const point of capturedCheckpoints) {
    if (
      !selected.has(point.hours) ||
      !capturedAt ||
      Date.parse(point.captured_at) >= Date.parse(capturedAt)
    ) {
      selected.set(point.hours, { ...point, hour: point.hours });
    }
  }

  const eligible = new Map<number, number[]>();
  for (const peer of curve?.peers ?? []) {
    for (const point of peer.points) {
      if (!point.covered) continue;
      const sample = eligible.get(point.hour) ?? [];
      sample.push(point[metric]);
      eligible.set(point.hour, sample);
    }
  }

  // The monthly view gives each day equal space, including its initial two days.
  const hours = horizon === 48 ? hourly : [24, 48, ...daily];
  return hours.map((hour) => {
    const point = selected.get(hour);
    const value = point?.[metric] ?? null;
    const measured = point?.covered === true || (value !== null && value > 0);
    const sample = eligible.get(hour) ?? [];
    const comparable = point?.covered && sample.length >= 10;
    if (comparable) sample.sort((a, b) => a - b);
    return {
      hour,
      value: measured ? value : null,
      covered: point?.covered ?? false,
      typical: comparable ? quantile(sample, 0.5) : null,
      range: comparable
        ? [quantile(sample, 0.25), quantile(sample, 0.75)]
        : null,
      peerCount: sample.length,
    };
  });
}
