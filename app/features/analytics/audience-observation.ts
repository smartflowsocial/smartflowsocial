import { z } from "zod";

export const audienceObservationVersion = "local-audience-v1";

const provenance = {
  observed_at: z.iso.datetime({ offset: true }).optional(),
  computed_at: z.iso.datetime({ offset: true }).optional(),
  policy: z.string().min(1).max(100).optional(),
  generation: z.int().nonnegative().optional(),
  reason: z.string().min(1).max(100).optional(),
};
const metric = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ready"),
    count: z.int().nonnegative(),
    ...provenance,
  }),
  z.object({
    status: z.enum(["pending", "stale", "unknown", "unavailable"]),
    count: z.never().optional(),
    ...provenance,
  }),
]);

export type AudienceMetric = z.infer<typeof metric>;

export function readAudienceMetric(payload: unknown): AudienceMetric {
  const parsed = metric.safeParse(payload);
  return parsed.success
    ? parsed.data
    : { status: "unavailable", reason: "invalid_metric" };
}
