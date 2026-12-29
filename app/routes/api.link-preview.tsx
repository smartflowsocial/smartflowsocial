import type { LoaderFunctionArgs } from "react-router";

import { getUserId } from "~/features/auth/session.server";
import { ExternalServiceError, ValidationError } from "~/lib/errors";
import { jsonResponse } from "~/lib/http/json-response";
import {
  fetchPublicResource,
  isAllowedPublicResourceUrl,
  readBoundedResource,
} from "~/lib/outbound-url.server";
import { buildCacheKey, getOrSetJson } from "~/lib/redis-cache.server";

const MAX_HTML_BYTES = 256 * 1024;

function parsePreview(html: string) {
  const title = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const description =
    html.match(
      /<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["'][^>]*>/i
    ) ??
    html.match(
      /<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["'][^>]*>/i
    );
  const image =
    html.match(
      /<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["'][^>]*>/i
    ) ??
    html.match(
      /<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["'][^>]*>/i
    );
  return {
    title: title?.[1]?.trim() ?? "",
    description: description?.[1]?.trim() ?? "",
    image: { url: image?.[1]?.trim() ?? "" },
  };
}

async function fetchPreview(target: URL) {
  let response: Response | null;
  try {
    response = await fetchPublicResource(target, {
      allowHttp: true,
      timeoutMs: 5000,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; LinkPreview/1.0)" },
    });
  } catch {
    throw new ExternalServiceError("Failed to fetch URL", 502);
  }
  if (!response)
    throw new ExternalServiceError("Invalid preview redirect", 502);
  if (!response.ok) {
    await response.body?.cancel();
    throw new ExternalServiceError(
      `Failed to fetch URL: HTTP ${response.status}`,
      response.status >= 500 ? 502 : response.status
    );
  }
  const bytes = await readBoundedResource(response, MAX_HTML_BYTES).catch(
    () => null
  );
  if (!bytes)
    throw new ExternalServiceError("Unable to read preview response", 502);
  return parsePreview(bytes.toString("utf8"));
}

export async function loader({ request, url }: LoaderFunctionArgs) {
  try {
    if (!(await getUserId(request))) {
      return jsonResponse(
        { error: "Authentication required" },
        { status: 401 }
      );
    }
    const raw = url.searchParams.get("url");
    const target = raw && URL.parse(raw);
    if (!target || !isAllowedPublicResourceUrl(target, true)) {
      throw new ValidationError("A public HTTP or HTTPS URL is required");
    }
    target.hash = "";
    const meta = await getOrSetJson({
      cache: "link-preview",
      key: buildCacheKey({
        namespace: "link-preview",
        version: "v2",
        parts: { targetUrl: target.href },
      }),
      ttlSeconds: 3600,
      negativeTtlSeconds: 60,
      shouldNegativeCache: (value) =>
        !value.title && !value.description && !value.image.url,
      compute: () => fetchPreview(target),
    });
    return { success: 1, meta };
  } catch (error) {
    if (error instanceof Response) return error;
    const { createErrorResponse } = await import("~/lib/error-handler.server");
    const [errorResponse, statusCode] = createErrorResponse(error);
    return jsonResponse(
      { success: false, error: errorResponse.error },
      { status: statusCode }
    );
  }
}
