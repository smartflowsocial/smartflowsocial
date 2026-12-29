import type { ActionFunctionArgs } from "react-router";

import { requireSession } from "~/features/auth/auth.server";
import { createDeferredEngagementAction } from "~/features/engagement";
import { ScheduleCapExceededError } from "~/features/payments/entitlements/schedule-cap-policy.server";
import { getQueueTypeByIdForUser } from "~/features/user";
import { withCSRFProtection } from "~/lib/csrf.server";
import { jsonResponse } from "~/lib/http/json-response";
import { validateSignedEventCryptographically } from "~/lib/validation/nostr-cryptographic.server";

function parseBody(value: unknown): {
  eventId: string;
  actionType: "reply" | "quote" | "repost";
  mode: "draft" | "schedule";
  content?: string;
  scheduledFor?: string | null;
  queueTypeId?: string | null;
  signedEvent: unknown;
} | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  const eventId = body["eventId"];
  const actionType = body["actionType"];
  const mode = body["mode"];
  if (typeof eventId !== "string" || !eventId) return null;
  if (
    actionType !== "reply" &&
    actionType !== "quote" &&
    actionType !== "repost"
  )
    return null;
  if (mode !== "draft" && mode !== "schedule") return null;

  return {
    eventId,
    actionType,
    mode,
    content: typeof body["content"] === "string" ? body["content"] : "",
    scheduledFor:
      typeof body["scheduledFor"] === "string" ? body["scheduledFor"] : null,
    queueTypeId:
      typeof body["queueTypeId"] === "string" ? body["queueTypeId"] : null,
    signedEvent: body["signedEvent"],
  };
}

export const action = withCSRFProtection(
  async ({ request }: ActionFunctionArgs) => {
    if (request.method !== "POST") {
      return jsonResponse(
        { success: false, error: "Method not allowed" },
        { status: 405 }
      );
    }
    try {
      const { userId, pubkey } = await requireSession(request);
      const raw: unknown = await request.json();
      if (
        raw &&
        typeof raw === "object" &&
        !Array.isArray(raw) &&
        (raw as Record<string, unknown>)["mode"] === "queue"
      ) {
        return jsonResponse(
          {
            success: false,
            error: "Queue is not supported for engagement actions",
          },
          { status: 400 }
        );
      }
      const body = parseBody(raw);
      if (!body) {
        return jsonResponse(
          {
            success: false,
            error: "eventId, actionType, and mode are required",
          },
          { status: 400 }
        );
      }
      if (
        body.queueTypeId &&
        !(await getQueueTypeByIdForUser(userId, body.queueTypeId))
      ) {
        return jsonResponse(
          { success: false, error: "Queue not found" },
          { status: 404 }
        );
      }
      const signedEvent =
        body.mode === "schedule"
          ? validateSignedEventCryptographically(body.signedEvent)
          : null;
      if (signedEvent && signedEvent.pubkey !== pubkey) {
        return jsonResponse(
          {
            success: false,
            error: "Signed event belongs to a different account",
          },
          { status: 403 }
        );
      }
      const result = await createDeferredEngagementAction({
        userId,
        eventId: body.eventId,
        actionType: body.actionType,
        mode: body.mode,
        content: body.content,
        scheduledFor: body.scheduledFor,
        queueTypeId: body.queueTypeId,
        signedEvent,
      });
      return jsonResponse({ success: true, ...result });
    } catch (error) {
      if (error instanceof Response) return error;
      if (error instanceof ScheduleCapExceededError) {
        return jsonResponse(
          { success: false, error: error.message },
          { status: 403 }
        );
      }
      const { handleActionError } = await import("~/lib/error-handler.server");
      return handleActionError(error);
    }
  }
);
