import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

import { getUserId } from "~/features/auth/auth.server";
import { withCSRFProtection } from "~/lib/csrf.server";
import { jsonResponse } from "~/lib/http/json-response";

export function loader(_args: LoaderFunctionArgs) {
  return jsonResponse({ error: "Use POST" }, { status: 405 });
}

export const action = withCSRFProtection(handleAction);

async function handleAction({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, { status: 405 });
  }

  if (!(await getUserId(request))) {
    return jsonResponse({ code: "UNAUTHENTICATED" as const }, { status: 401 });
  }

  // Older clients interpret this response as a request to use their browser wallet.
  return jsonResponse({ code: "NO_NWC" as const }, { status: 400 });
}
