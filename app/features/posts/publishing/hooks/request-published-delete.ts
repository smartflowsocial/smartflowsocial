import { QUERY_SESSION_HEADER } from "~/lib/query/session-query-header";
import type { createSessionQueryScope } from "~/lib/query/session-query-scope";
import { readJsonActionData } from "~/lib/remix/fetch-json";

export class PublishedDeleteError extends Error {
  constructor(
    readonly outcome: "rejected" | "unconfirmed",
    message: string
  ) {
    super(message);
    this.name = "PublishedDeleteError";
  }
}

const unconfirmedMessage =
  "The deletion could not be confirmed. Check the refreshed list before trying again.";

export async function requestPublishedDelete(
  body: FormData,
  scope: Pick<ReturnType<typeof createSessionQueryScope>, "session" | "signal">
) {
  if (!scope.session || scope.signal.aborted) {
    throw new PublishedDeleteError(
      "rejected",
      "Your session changed. Refresh before deleting posts."
    );
  }

  let response: Response;
  try {
    response = await fetch("/api/dashboard/published", {
      method: "POST",
      body,
      credentials: "same-origin",
      redirect: "error",
      headers: { [QUERY_SESSION_HEADER]: scope.session },
      signal: scope.signal,
    });
  } catch {
    throw new PublishedDeleteError("unconfirmed", unconfirmedMessage);
  }

  const payload = await readJsonActionData(response);
  scope.signal.throwIfAborted();
  if (
    response.ok &&
    payload &&
    typeof payload === "object" &&
    "success" in payload &&
    payload.success === true
  ) {
    return;
  }
  if ([400, 401, 403, 409].includes(response.status)) {
    const message =
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : "The server rejected the deletion.";
    throw new PublishedDeleteError("rejected", message);
  }
  throw new PublishedDeleteError("unconfirmed", unconfirmedMessage);
}
