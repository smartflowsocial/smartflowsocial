import type { LoaderFunctionArgs } from "react-router";

import { requireSession } from "~/features/auth/auth.server";
import { isReferralAdmin } from "~/features/referral/referral-admin.server";
import {
  getErrorMetrics,
  getErrorRate,
  getTopErrorCodes,
  isErrorRateHigh,
} from "~/lib/error-metrics.server";
import { jsonResponse } from "~/lib/http/json-response";

/**
 * API endpoint to get error metrics
 * GET /api/error-metrics
 *
 * Returns aggregate metrics to configured operators.
 */
export async function loader({ request, url }: LoaderFunctionArgs) {
  const { pubkey } = await requireSession(request);
  if (!isReferralAdmin(pubkey)) {
    return jsonResponse({ error: "Forbidden" }, { status: 403 });
  }

  const summary = url.searchParams.get("summary") === "true";
  const topErrors = url.searchParams.get("top");
  const checkRate = url.searchParams.get("checkRate") === "true";

  if (summary) {
    const metrics = getErrorMetrics({ includeRecent: false });
    const errorRate = getErrorRate();
    const rateHigh = isErrorRateHigh(10); // 10 errors per minute threshold

    return jsonResponse({
      summary: metrics,
      errorRate: {
        perMinute: errorRate,
        isHigh: rateHigh,
        threshold: 10,
      },
    });
  }

  if (topErrors) {
    const limit = parseInt(topErrors, 10) || 10;
    return jsonResponse({
      topErrors: getTopErrorCodes(limit),
    });
  }

  if (checkRate) {
    const rate = getErrorRate();
    const threshold = 10;
    return jsonResponse({
      errorRate: rate,
      isHigh: rate > threshold,
      threshold,
    });
  }

  // Return full metrics by default
  return jsonResponse({
    metrics: getErrorMetrics({ includeRecent: false }),
    errorRate: getErrorRate(),
  });
}
