import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

import {
  getSessionId,
  querySessionIdentity,
} from "~/features/auth/session.server";
import { jsonResponse } from "~/lib/http/json-response";
import { QUERY_SESSION_HEADER } from "~/lib/query/session-query-header";

function isDataResult(result: object): result is {
  type: "DataWithResponseInit";
  data: unknown;
  init?: number | ResponseInit | null;
} {
  return (
    "type" in result &&
    result.type === "DataWithResponseInit" &&
    "data" in result
  );
}

/** Turn a loader or action result into a JSON Response for a resource route. */
export function toJsonResponse(result: unknown): Response {
  if (result instanceof Response) return result;
  if (result !== null && typeof result === "object" && isDataResult(result)) {
    const init = result.init;
    const responseInit =
      typeof init === "number" ? { status: init } : (init ?? undefined);
    return jsonResponse(result.data, responseInit);
  }
  return jsonResponse(result ?? null);
}

export function jsonLoader(
  load: (args: LoaderFunctionArgs) => Promise<unknown>
) {
  return async function loader(args: LoaderFunctionArgs) {
    try {
      const expectedSession = args.request.headers.get(QUERY_SESSION_HEADER);
      if (expectedSession !== null) {
        const sessionId = await getSessionId(args.request);
        if (!sessionId || querySessionIdentity(sessionId) !== expectedSession) {
          return jsonResponse(
            { error: "Your session changed." },
            { status: 409 }
          );
        }
      }
      return toJsonResponse(await load(args));
    } catch (error) {
      if (error instanceof Response) return error;
      const { handleLoaderError } = await import("~/lib/error-handler.server");
      return handleLoaderError(error, {});
    }
  };
}

export function jsonAction(
  act: (args: ActionFunctionArgs) => Promise<unknown>
) {
  return async function action(args: ActionFunctionArgs) {
    return toJsonResponse(await act(args));
  };
}
