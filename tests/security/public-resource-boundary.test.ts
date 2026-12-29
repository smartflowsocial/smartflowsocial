import type * as nodeDns from "node:dns";

import { RouterContextProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ValidationError } from "~/lib/errors";
import { fetchPublicResource } from "~/lib/outbound-url.server";
import { loader as linkPreview } from "~/routes/api.link-preview";
import { loader as notificationAsset } from "~/routes/api.notification-asset";

const { getUserId } = vi.hoisted(() => ({
  getUserId: vi.fn(
    async (_request: Request): Promise<string | null> => "preview-user"
  ),
}));
vi.mock("~/features/auth/session.server", () => ({ getUserId }));

const { dnsLookup } = vi.hoisted(() => ({ dnsLookup: vi.fn() }));

vi.mock("node:dns", async (original) => ({
  ...(await original<typeof nodeDns>()),
  lookup: dnsLookup,
}));

function routeArgs(path: string, upstream: string) {
  const url = new URL(path, "http://localhost:3000");
  url.searchParams.set("url", upstream);
  const request = new Request(url);
  return {
    request,
    url,
    params: {},
    context: new RouterContextProvider(),
    pattern: path,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  dnsLookup.mockReset();
});

describe("public resource connections", () => {
  it("rejects an anonymous preview before any upstream fetch", async () => {
    getUserId.mockResolvedValueOnce(null);
    const fetchPreview = vi.fn();
    vi.stubGlobal("fetch", fetchPreview);
    const response = await linkPreview(
      routeArgs("/api/link-preview", "https://preview.invalid")
    );
    expect(response).toMatchObject({ status: 401 });
    expect(fetchPreview).not.toHaveBeenCalled();
  });

  it("rejects private DNS answers at actual connection time", async () => {
    dnsLookup.mockImplementationOnce(
      (
        _hostname: string,
        _options: nodeDns.LookupAllOptions,
        callback: (
          error: Error | null,
          addresses: nodeDns.LookupAddress[]
        ) => void
      ) => callback(null, [{ address: "127.0.0.1", family: 4 }])
    );

    await expect(
      fetchPublicResource(new URL("https://preview.invalid"), {
        headers: {},
        timeoutMs: 2000,
      })
    ).rejects.toThrow();
    expect(dnsLookup).toHaveBeenCalledExactlyOnceWith(
      "preview.invalid",
      { all: true },
      expect.any(Function)
    );
  });

  it.each(["http://127.0.0.1", "https://[::1]", "https://public.invalid:8443"])(
    "rejects disallowed preview destinations before fetching",
    async (target) => {
      const requestFetch = vi.fn();
      vi.stubGlobal("fetch", requestFetch);
      const response = await linkPreview(
        routeArgs("/api/link-preview", target)
      );
      expect(response).toBeInstanceOf(Response);
      if (response instanceof Response) expect(response.status).toBe(400);
      expect(requestFetch).not.toHaveBeenCalled();
    }
  );

  it("stops a preview redirect before requesting a private address", async () => {
    const requestFetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1" },
      })
    );
    vi.stubGlobal("fetch", requestFetch);

    const response = await linkPreview(
      routeArgs("/api/link-preview", "https://preview.invalid")
    );
    expect(response).toBeInstanceOf(Response);
    if (response instanceof Response) expect(response.status).toBe(502);
    expect(requestFetch).toHaveBeenCalledTimes(1);
  });

  it("allows a public redirect within the preview deadline", async () => {
    const requestFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 301, headers: { location: "/index" } })
      )
      .mockResolvedValueOnce(new Response("<title>Public preview</title>"));
    vi.stubGlobal("fetch", requestFetch);

    const response = await linkPreview(
      routeArgs("/api/link-preview", "https://preview.invalid")
    );
    expect(response).toEqual({
      success: 1,
      meta: { title: "Public preview", description: "", image: { url: "" } },
    });
    expect(requestFetch).toHaveBeenCalledTimes(2);
    expect(requestFetch).toHaveBeenLastCalledWith(
      "https://preview.invalid/index",
      expect.objectContaining({ redirect: "manual" })
    );
  });

  it("rejects an oversized preview with no content length", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(new Uint8Array(256 * 1024 + 1)))
    );

    const response = await linkPreview(
      routeArgs("/api/link-preview", "https://preview.invalid")
    );
    expect(response).toBeInstanceOf(Response);
    if (response instanceof Response) expect(response.status).toBe(502);
  });

  it("checks the notification host allowlist after a redirect", async () => {
    const requestFetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 307,
        headers: { location: "https://elsewhere.invalid/avatar.png" },
      })
    );
    vi.stubGlobal("fetch", requestFetch);

    await expect(
      notificationAsset(
        routeArgs("/api/notification-asset", "https://nostr.build/avatar.png")
      )
    ).rejects.toBeInstanceOf(ValidationError);
    expect(requestFetch).toHaveBeenCalledTimes(1);
  });

  it("isolates active content returned from an allowed image host", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<svg/>", {
          headers: { "content-type": "image/svg+xml" },
        })
      )
    );

    const response = await notificationAsset(
      routeArgs("/api/notification-asset", "https://nostr.build/avatar.svg")
    );
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'none'; sandbox"
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
