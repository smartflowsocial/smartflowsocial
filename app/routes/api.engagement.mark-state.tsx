import type { ActionFunctionArgs } from "react-router";

import { requireUserId } from "~/features/auth/auth.server";
import { markEngagementItemState } from "~/features/engagement/engagement-mark-state.server";
import { withCSRFProtection } from "~/lib/csrf.server";
import { jsonResponse } from "~/lib/http/json-response";

function parseBody(value: unknown): {
  eventId: string;
  repliedFromApp?: boolean;
  state?:
    | "UNHANDLED"
    | "DRAFTED"
    | "SCHEDULED"
    | "REPLIED"
    | "IGNORED"
    | "SNOOZED"
    | "HANDLED";
  snoozedUntil?: string | null;
} | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  const eventId = body["eventId"];
  if (typeof eventId !== "string") return null;
  const repliedFromApp =
    typeof body["repliedFromApp"] === "boolean"
      ? body["repliedFromApp"]
      : undefined;
  const state =
    typeof body["state"] === "string"
      ? (body["state"] as
          | "UNHANDLED"
          | "DRAFTED"
          | "SCHEDULED"
          | "REPLIED"
          | "IGNORED"
          | "SNOOZED"
          | "HANDLED")
      : undefined;
  const snoozedUntil =
    typeof body["snoozedUntil"] === "string"
      ? body["snoozedUntil"]
      : body["snoozedUntil"] === null
        ? null
        : undefined;
  return { eventId, repliedFromApp, state, snoozedUntil };
}

export const action = withCSRFProtection(handleAction);

async function handleAction({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return jsonResponse(
      { success: false, error: "Method not allowed" },
      { status: 405 }
    );
  }

  try {
    const userId = await requireUserId(request);
    const body = parseBody(await request.json());
    if (!body) {
      return jsonResponse(
        { success: false, error: "eventId is required" },
        { status: 400 }
      );
    }

    const result = await markEngagementItemState(userId, {
      eventId: body.eventId,
      repliedFromApp: body.repliedFromApp,
      state: body.state,
      snoozedUntil: body.snoozedUntil ? new Date(body.snoozedUntil) : null,
    });

    if (!result.success) {
      return jsonResponse(
        { success: false, error: result.error ?? "Failed to update state" },
        { status: 400 }
      );
    }

    return jsonResponse({ success: true });
  } catch (error) {
    if (error instanceof Response) return error;
    const { handleActionError } = await import("~/lib/error-handler.server");
    return handleActionError(error);
  }
}
