import { quantile, type Milestone, type MilestoneMetric } from "./milestones";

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

export function postAgeRows(
  curve: PostAgeComparison | null,
  capturedCheckpoints: Milestone[],
  metric: MilestoneMetric,
  horizon: 48 | 720
) {
  const selected = new Map<number, PostAgePoint>(
    capturedCheckpoints.map((point) => [
      point.hours,
      { ...point, hour: point.hours },
    ])
  );
  for (const point of curve?.series.points ?? [])
    selected.set(point.hour, point);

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
