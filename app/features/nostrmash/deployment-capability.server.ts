import { z } from "zod";

import { nostrmashRequest } from "./api.server";
import type { paths } from "./native-contract.generated";

type Capabilities =
  paths["/api/v1/capabilities"]["get"]["responses"][200]["content"]["application/json"];
type CreatorCapability = Capabilities["features"]["creator_analytics"];
const creatorCapability = z.object({
  support: z.enum([
    "supported",
    "temporarily_unavailable",
    "unsupported",
    "unknown",
  ]),
  coverage: z.enum([
    "available",
    "partial",
    "unknown",
    "outside_retained_window",
    "empty",
  ]),
}) satisfies z.ZodType<CreatorCapability>;

const capabilityResponse = z.object({
  version: z.literal(1),
  features: z.object({
    creator_analytics: creatorCapability,
  }),
});

export async function readCreatorDeploymentCapability() {
  const response = await nostrmashRequest("/api/v1/capabilities", {
    timeoutMs: 1500,
    readErrorStatusOnly: true,
  });
  if (!response || response.status === 429 || response.status >= 500) {
    return { support: "temporarily_unavailable", coverage: "unknown" } as const;
  }
  const payload = capabilityResponse.safeParse(
    response.status === 200 ? response.body : null
  ).data;
  return (
    payload?.features.creator_analytics ??
    ({ support: "unknown", coverage: "unknown" } as const)
  );
}
