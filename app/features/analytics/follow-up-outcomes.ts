import { milestoneMetrics, type Milestone } from "./milestones";

export function summarizeFollowUp(
  post: {
    nostrEventId: string | null;
    currentState: string;
    goalHours: number;
    goalMetric: string;
  },
  checkpoints: Milestone[],
  sourceId: string
) {
  const metric =
    milestoneMetrics.find((item) => item === post.goalMetric) ?? "replies";
  const hours =
    post.goalHours === 1 || post.goalHours === 168 ? post.goalHours : 24;
  const current =
    post.currentState === "PUBLISHED"
      ? checkpoints.find(
          (point) => point.id === post.nostrEventId && point.hours === hours
        )
      : null;
  const source = checkpoints.find(
    (point) => point.id === sourceId && point.hours === hours
  );
  const comparable =
    current?.covered &&
    source?.covered &&
    current.id !== source.id &&
    current.format === source.format &&
    current.created_at >= source.created_at;
  return {
    goalHours: hours,
    goalMetric: metric,
    result: current?.[metric] ?? null,
    measuredAt: current?.captured_at ?? null,
    covered: current?.covered === true,
    sourceResult: comparable ? source[metric] : null,
  };
}
