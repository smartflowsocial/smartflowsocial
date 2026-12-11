import { analyticsRange } from "./analytics-range.server";
import { readPublishingEvidence } from "./data/publishing-analytics.server";

export async function loadPublishingAnalytics(
  userId: string,
  timezone: string | null,
  params: URLSearchParams
) {
  const range = analyticsRange(timezone, params);
  const evidence = await readPublishingEvidence(userId, range.start, range.end);
  return {
    from: range.from,
    to: range.to,
    timezone: range.timezone,
    error: range.error,
    ...evidence,
  };
}

export type PublishingAnalyticsView = Awaited<
  ReturnType<typeof loadPublishingAnalytics>
>;
