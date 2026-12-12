import { analyticsRange } from "./analytics-range.server";
import { readPublishingEvidence } from "./data/publishing-analytics.server";
import { readPublishingDelivery } from "./data/publishing-delivery.server";
import { deliveryOutcomes, deliveryPageSize } from "./publishing-delivery";

export async function loadPublishingAnalytics(
  userId: string,
  timezone: string | null,
  params: URLSearchParams,
  now = new Date()
) {
  const range = analyticsRange(timezone, params, now);
  const queue = params.get("deliveryQueue");
  const outcome =
    deliveryOutcomes.find((key) => key === params.get("deliveryOutcome")) ??
    null;
  const requestedPage = Number(params.get("deliveryPage"));
  const page =
    requestedPage > 0 &&
    Number.isSafeInteger(requestedPage) &&
    Number.isSafeInteger(requestedPage * deliveryPageSize)
      ? requestedPage
      : 1;
  const filter = {
    queue: queue && /^[a-z0-9_-]{1,128}$/i.test(queue) ? queue : null,
    outcome,
    page,
  };
  const [evidence, delivery] = await Promise.all([
    readPublishingEvidence(userId, range.start, range.end),
    readPublishingDelivery({
      userId,
      start: range.start,
      end: range.end,
      now,
      ...filter,
    }),
  ]);
  return {
    from: range.from,
    to: range.to,
    timezone: range.timezone,
    error: range.error,
    ...evidence,
    delivery: { ...delivery, ...filter, checkedAt: now.toISOString() },
  };
}

export type PublishingAnalyticsView = Awaited<
  ReturnType<typeof loadPublishingAnalytics>
>;
