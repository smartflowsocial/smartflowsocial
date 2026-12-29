import { RouterContextProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";

import {
  querySessionIdentity,
  sessionStorage,
} from "~/features/auth/session.server";
import { jsonLoader } from "~/lib/remix/json-response.server";

async function requestWithSession(sessionId: string, scope?: string) {
  const session = await sessionStorage.getSession();
  session.set("verifiedSessionId", sessionId);
  const request = new Request("https://example.test/api/dashboard/calendar");
  request.headers.set("Cookie", await sessionStorage.commitSession(session));
  if (scope) request.headers.set("X-SFS-Query-Session", scope);
  return request;
}

function loaderArgs(
  request: Request
): Parameters<ReturnType<typeof jsonLoader>>[0] {
  return {
    request,
    params: {},
    context: new RouterContextProvider(),
    url: new URL(request.url),
    pattern: "/api/dashboard/calendar",
  };
}

describe("dashboard JSON session binding", () => {
  it("keeps the identity stable for a session and independent of the cookie identifier", () => {
    const identity = querySessionIdentity("fixture-first-session");
    expect(identity).toBe(querySessionIdentity("fixture-first-session"));
    expect(identity).not.toContain("fixture-first-session");
    expect(identity).not.toBe(querySessionIdentity("fixture-second-session"));
  });

  it("passes regular loader requests and scoped reads for the same session", async () => {
    const load = vi.fn().mockResolvedValue({ entries: [] });
    const loader = jsonLoader(load);
    const match = await requestWithSession(
      "session-a",
      querySessionIdentity("session-a")
    );
    const unscoped = await requestWithSession("session-a");
    await expect((await loader(loaderArgs(match))).json()).resolves.toEqual({
      entries: [],
    });
    await expect((await loader(loaderArgs(unscoped))).json()).resolves.toEqual({
      entries: [],
    });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("returns a conflict without reading the later account", async () => {
    const load = vi.fn().mockResolvedValue({ entries: [] });
    const request = await requestWithSession(
      "session-b",
      querySessionIdentity("session-a")
    );
    const response = await jsonLoader(load)(loaderArgs(request));
    expect(response.status).toBe(409);
    expect(load).not.toHaveBeenCalled();
  });
});
