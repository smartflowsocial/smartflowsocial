import {
  publishedDeleteKey,
  publishedDeleteResponse,
  type PublishedDeleteItem,
} from "~/features/posts/published-delete-result";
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
  "The deletion could not be confirmed and may still be in progress. Check the list again later before deleting anything else.";

export async function requestPublishedDelete(
  body: FormData,
  scope: Pick<ReturnType<typeof createSessionQueryScope>, "session" | "signal">,
  items: readonly PublishedDeleteItem[]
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
  const parsed = publishedDeleteResponse.safeParse(payload);
  if (response.ok && parsed.success) {
    const expected = new Set(items.map(publishedDeleteKey));
    const { results, success } = parsed.data;
    const complete =
      results.length === expected.size &&
      results.every((item) => expected.delete(publishedDeleteKey(item)));
    if (
      complete &&
      success === results.every((item) => item.outcome === "deleted")
    ) {
      return results;
    }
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
