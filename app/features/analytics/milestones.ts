export const milestoneMetrics = [
  "replies",
  "reactions",
  "reposts",
  "zaps",
  "sats",
] as const;
export type MilestoneMetric = (typeof milestoneMetrics)[number];

export interface Milestone {
  id: string;
  created_at: number;
  format: string;
  hours: 1 | 24 | 168;
  covered: boolean;
  captured_at: string;
  corrected_at?: string;
  replies: number;
  reactions: number;
  reposts: number;
  zaps: number;
  sats: number;
}

export function sameAgeComparison(
  measurements: Milestone[],
  eventId: string,
  hours: Milestone["hours"],
  metric: MilestoneMetric,
  allFormats: boolean
) {
  const subject = measurements.find(
    (item) => item.id === eventId && item.hours === hours
  );
  if (!subject) return null;
  const peers = [
    ...new Map(
      measurements
        .filter(
          (item) =>
            item.id !== eventId &&
            item.hours === hours &&
            item.created_at < subject.created_at &&
            item.created_at >= subject.created_at - 90 * 86_400 &&
            item.covered &&
            subject.covered &&
            (allFormats || item.format === subject.format)
        )
        .map((item) => [item.id, item])
    ).values(),
  ];
  const values = peers.map((item) => item[metric]).sort((a, b) => a - b);
  return {
    subject,
    peers,
    typical: values.length < 10 ? null : quantile(values, 0.5),
    lower: values.length < 10 ? null : quantile(values, 0.25),
    upper: values.length < 10 ? null : quantile(values, 0.75),
  };
}

export function quantile(values: number[], fraction: number) {
  const rank = (values.length - 1) * fraction;
  const start = Math.floor(rank);
  const low = values[start] ?? 0;
  const high = values[Math.ceil(rank)] ?? low;
  return low + (high - low) * (rank - start);
}
