import type { ActionFunctionArgs } from "react-router";

import { requireUserId } from "~/features/auth/auth.server";
import { commitMediaIngest } from "~/features/upload";
import { withCSRFProtection } from "~/lib/csrf.server";
import { logInfo } from "~/lib/error-logger.server";
import { jsonResponse } from "~/lib/http/json-response";

interface CommitItemPayload {
  fileName: string;
  url: string;
  size: number;
  mimeType: string;
  provider:
    | "S3"
    | "BLOSSOM_PRIMAL"
    | "BLOSSOM_BLOSSTR"
    | "BLOSSOM_SFS"
    | "BLOSSOM_CUSTOM";
  sha256?: string;
}

function isCommitItemPayload(value: unknown): value is CommitItemPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  return (
    typeof payload["fileName"] === "string" &&
    typeof payload["url"] === "string" &&
    typeof payload["size"] === "number" &&
    typeof payload["mimeType"] === "string" &&
    typeof payload["provider"] === "string" &&
    (payload["sha256"] === undefined || typeof payload["sha256"] === "string")
  );
}

export const action = withCSRFProtection(
  async ({ request }: ActionFunctionArgs) => {
    try {
      const userId = await requireUserId(request);
      const payload = (await request.json()) as {
        items?: unknown[];
        intentId?: string;
      };
      const items = Array.isArray(payload.items) ? payload.items : [];
      if (
        items.length === 0 ||
        !items.every((item) => isCommitItemPayload(item))
      ) {
        return jsonResponse({ error: "invalid_request" }, { status: 400 });
      }
      const intentId =
        typeof payload.intentId === "string" ? payload.intentId : undefined;
      if (!intentId) {
        return jsonResponse({ error: "invalid_media_intent" }, { status: 400 });
      }
      const result = await commitMediaIngest(userId, items, { intentId });
      logInfo("media_commit_completed", {
        userId,
        itemCount: items.length,
        committedCount: result.committed.length,
        intentId,
      });
      return jsonResponse(result);
    } catch (error) {
      if (error instanceof Response) return error;
      const message = error instanceof Error ? error.message : String(error);
      if (
        message.includes("MEDIA_PROVIDER_MISMATCH") ||
        message.includes("media_intent_") ||
        message.includes("invalid_media_intent")
      ) {
        return jsonResponse(
          {
            error: "MEDIA_PROVIDER_MISMATCH",
            message:
              "Media provider mismatch detected. Please refresh and try again.",
          },
          { status: 409 }
        );
      }
      const { handleActionError } = await import("~/lib/error-handler.server");
      return handleActionError(error);
    }
  }
);

export async function loader() {
  return jsonResponse({ message: "Media commit endpoint" });
}
