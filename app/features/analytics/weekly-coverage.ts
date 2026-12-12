import { z } from "zod";

const projection = z.string().regex(/^[a-z0-9][a-z0-9.-]{0,62}$/);
const reason = z.enum([
  "indexed_scope_confirmed",
  "coverage_unconfirmed",
  "projection_pending",
  "outside_retention",
  "evidence_limit",
]);
export const weeklyProvenanceSchema = z.object({
  measurement: z.object({
    source: z.literal("nostrmash"),
    dictionary_version: projection,
    projection_version: projection,
  }),
  measured_at: z.iso.datetime({ offset: true }),
  coverage: z.object({
    retained_from: z.int().nonnegative().max(253402300799),
    conversations_reason: reason,
    support_reason: reason,
  }),
});

export type WeeklyProvenance = z.infer<typeof weeklyProvenanceSchema>;
export const weeklyCoverageStatus = z.enum([
  "covered",
  "observed",
  "pending",
  "limited",
]);
type CoverageStatus = z.infer<typeof weeklyCoverageStatus>;
type CoverageReason = z.infer<typeof reason>;

export function keepsWeeklyCoverage(
  saved: CoverageStatus,
  incoming: CoverageStatus
) {
  if (saved === "covered") return incoming === "covered";
  if (saved === "observed")
    return incoming === "covered" || incoming === "observed";
  return true;
}

export function readWeeklyProvenance(
  body: unknown,
  conversations: CoverageStatus,
  support: CoverageStatus
): WeeklyProvenance | null {
  const saved = z
    .object({ provenance: z.unknown().optional() })
    .safeParse(body);
  const parsed = weeklyProvenanceSchema.safeParse(
    saved.data?.provenance ?? body
  );
  if (!parsed.success) return null;
  const statuses: Record<CoverageReason, CoverageStatus[]> = {
    indexed_scope_confirmed: ["covered"],
    coverage_unconfirmed: ["observed", "pending"],
    projection_pending: ["observed", "pending"],
    outside_retention: ["pending"],
    evidence_limit: ["limited"],
  };
  const { coverage } = parsed.data;
  return statuses[coverage.conversations_reason].includes(conversations) &&
    statuses[coverage.support_reason].includes(support)
    ? parsed.data
    : null;
}
