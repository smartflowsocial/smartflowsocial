import type { ActionFunctionArgs } from "react-router";
import { z } from "zod";

import { recordAnalyticsWebVital } from "~/features/analytics/collection-metrics.server";
import { recordMobileVital } from "~/features/analytics/data/analytics-quality.server";
import { getUserId } from "~/features/auth/session.server";
import { logInfo, logWarning } from "~/lib/error-logger.server";
import { jsonResponse } from "~/lib/http/json-response";
import { validateOrigin } from "~/lib/security.server";

const analyticsReport = z.strictObject({
  scope: z.literal("analytics-document"),
  name: z.enum(["LCP", "INP"]),
  device: z.enum(["mobile", "other"]),
  value: z.number().nonnegative().max(120_000),
});

async function ingestAnalyticsReport(request: Request, raw: unknown) {
  const parsed = analyticsReport.safeParse(raw);
  if (!parsed.success)
    return jsonResponse({ error: "Invalid Analytics metric" }, { status: 400 });
  if (!request.headers.get("origin") && !request.headers.get("referer"))
    return jsonResponse({ error: "Origin required" }, { status: 403 });
  try {
    validateOrigin(request);
  } catch {
    return jsonResponse({ error: "Invalid origin" }, { status: 403 });
  }
  if (!(await getUserId(request)))
    return jsonResponse({ error: "Authentication required" }, { status: 401 });
  const { name, device, value } = parsed.data;
  recordAnalyticsWebVital(name, device, value);
  if (device === "mobile") {
    try {
      await recordMobileVital(name, value);
    } catch (error) {
      logWarning("Analytics mobile metric could not be saved", {
        metric: name,
        error: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }
  return new Response(null, { status: 204 });
}

interface WebVitalMetric {
  name: string;
  value: number;
  id?: string;
  path?: string;
  rating?: string;
}

function toWebVitalMetric(value: unknown): WebVitalMetric | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate["name"] !== "string" ||
    typeof candidate["value"] !== "number"
  ) {
    return null;
  }

  return {
    name: candidate["name"],
    value: candidate["value"],
    id: typeof candidate["id"] === "string" ? candidate["id"] : undefined,
    path: typeof candidate["path"] === "string" ? candidate["path"] : undefined,
    rating:
      typeof candidate["rating"] === "string" ? candidate["rating"] : undefined,
  };
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const rawBody: unknown = await request.json();
    if (rawBody && typeof rawBody === "object" && "scope" in rawBody)
      return await ingestAnalyticsReport(request, rawBody);
    const metric = toWebVitalMetric(rawBody);
    if (!metric) {
      return jsonResponse({ error: "Invalid metric payload" }, { status: 400 });
    }

    logInfo("web-vital", {
      metric: metric.name,
      value: metric.value,
      rating: metric.rating,
      id: metric.id,
      path: metric.path,
      userAgent: request.headers.get("user-agent") ?? undefined,
    });

    return jsonResponse({ ok: true });
  } catch (error) {
    logWarning("web-vital-ingest-failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return jsonResponse({ error: "Invalid JSON payload" }, { status: 400 });
  }
}
