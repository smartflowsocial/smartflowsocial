import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

const text = z.string().min(1).max(800);
const identifier = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
const version = z.string().regex(/^[a-z0-9][a-z0-9.-]{0,30}$/);
const definition = z.object({
  id: identifier,
  label: text,
  subject: text,
  unit: text,
  time_basis: z.enum(["lifetime", "activity window"]),
  definition: text,
  policy: text,
});
const dictionary = z.object({
  version,
  source: z.literal("nostrmash"),
  notes: text,
  metrics: z.array(definition).min(1).max(40),
});

export async function loadMetricDictionary() {
  const response = await nostrmashRequest("/api/v1/analytics/metrics", {
    timeoutMs: 1800,
  });
  const result = dictionary.safeParse(
    response?.status === 200 ? response.body : null
  );
  if (!result.success) return null;
  const { metrics } = result.data;
  return new Set(metrics.map((metric) => metric.id)).size === metrics.length
    ? result.data
    : null;
}

export type MetricDictionary = NonNullable<
  Awaited<ReturnType<typeof loadMetricDictionary>>
>;
