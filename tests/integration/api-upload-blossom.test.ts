import { RouterContextProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/features/auth/auth.server", () => ({
  requireUserId: vi.fn(),
}));

vi.mock("~/features/user", () => ({
  loadUploadProviderSettings: vi.fn(),
}));

vi.mock("~/features/upload", async (original) => {
  const { blossomMediaUrl, inspectExternalBlossomObject } =
    await original<typeof uploadModule>();
  return {
    blossomMediaUrl,
    inspectExternalBlossomObject,
    createMediaIfMissing: vi.fn(),
    recordBlossomCompatUsage: vi.fn(),
  };
});

import { asRouteResponse } from "../utils/action-test-helpers";

import { requireUserId } from "~/features/auth/auth.server";
import type * as uploadModule from "~/features/upload";
import {
  createMediaIfMissing,
  recordBlossomCompatUsage,
} from "~/features/upload";
import { loadUploadProviderSettings } from "~/features/user";
import type * as envModule from "~/lib/env.server";
import type * as outboundModule from "~/lib/outbound-url.server";
import { action, loader } from "~/routes/api.upload-blossom";

const hash = "a".repeat(64);
const hostedUrl = `https://blossom.example/${hash}.jpg`;
const foreignProviderUrl = `https://blossom.primal.net/${hash}.jpg`;

vi.mock("~/lib/env.server", async (original) => {
  const { env } = await original<typeof envModule>();
  return { env: { ...env, BLOSSOM_SFS_PUBLIC_URL: "https://blossom.example" } };
});
const upstream = vi.hoisted(() => vi.fn());
vi.mock("~/lib/outbound-url.server", async (original) => ({
  ...(await original<typeof outboundModule>()),
  fetchPublicResource: upstream,
}));

describe("API: Upload Blossom", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (requireUserId as ReturnType<typeof vi.fn>).mockResolvedValue("user-1");
    (loadUploadProviderSettings as ReturnType<typeof vi.fn>).mockResolvedValue({
      provider: "BLOSSOM_SFS",
    });
    (createMediaIfMissing as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: "media-1",
      created: true,
    });
    (recordBlossomCompatUsage as ReturnType<typeof vi.fn>).mockResolvedValue(
      undefined
    );
  });

  it("returns normalized file payload for valid blossom tags", async () => {
    const request = new Request("http://localhost:3000/api/upload-blossom", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fileName: "cover.jpg",
        tags: [
          ["url", hostedUrl],
          ["x", hash],
          ["size", "1024"],
          ["m", "image/jpeg"],
        ],
      }),
    });

    const response = await action({
      request,
      params: {},
      context: new RouterContextProvider(),
      url: new URL(request.url),
      pattern: "*",
    });
    const responseObj = await asRouteResponse(response);
    const data = (await responseObj.json()) as {
      success?: boolean;
      data?: { file?: { url?: string; provider?: string } };
    };

    expect(responseObj.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.data?.file?.url).toBe(hostedUrl);
    expect(data.data?.file?.provider).toBe("BLOSSOM_SFS");
    expect(createMediaIfMissing).not.toHaveBeenCalled();
  });

  it("rejects when user provider is not blossom", async () => {
    (loadUploadProviderSettings as ReturnType<typeof vi.fn>).mockResolvedValue({
      provider: "S3",
    });

    const request = new Request("http://localhost:3000/api/upload-blossom", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tags: [["url", "https://example.com/a.jpg"]],
      }),
    });

    const response = await action({
      request,
      params: {},
      context: new RouterContextProvider(),
      url: new URL(request.url),
      pattern: "*",
    });
    const responseObj = await asRouteResponse(response);

    expect(responseObj.status).toBe(403);
  });

  it("returns validation error when required tags are missing", async () => {
    const request = new Request("http://localhost:3000/api/upload-blossom", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tags: [["url", "https://example.com/a.jpg"]],
      }),
    });

    const response = await action({
      request,
      params: {},
      context: new RouterContextProvider(),
      url: new URL(request.url),
      pattern: "*",
    });
    const responseObj = await asRouteResponse(response);
    const data = (await responseObj.json()) as {
      success?: boolean;
      error?: unknown;
    };

    expect(responseObj.status).toBe(400);
    expect(data.success).toBe(false);
    expect(data.error).toBeDefined();
  });

  it("persists metadata for non-SFS Blossom providers", async () => {
    (loadUploadProviderSettings as ReturnType<typeof vi.fn>).mockResolvedValue({
      provider: "BLOSSOM_PRIMAL",
    });
    upstream.mockResolvedValueOnce(
      new Response(null, {
        headers: { "content-type": "image/jpeg", "content-length": "1024" },
      })
    );
    const request = new Request("http://localhost:3000/api/upload-blossom", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fileName: "cover.jpg",
        tags: [
          ["url", foreignProviderUrl],
          ["x", hash],
          ["size", "1024"],
          ["m", "image/jpeg"],
        ],
      }),
    });

    const response = await action({
      request,
      params: {},
      context: new RouterContextProvider(),
      url: new URL(request.url),
      pattern: "*",
    });
    const responseObj = await asRouteResponse(response);
    expect(responseObj.status).toBe(200);
    expect(createMediaIfMissing).toHaveBeenCalled();
    expect(recordBlossomCompatUsage).toHaveBeenCalled();
  });

  it("loader returns endpoint description", async () => {
    const response = await loader();
    const data = (await response.json()) as { message?: string };
    expect(data.message).toBe("Blossom Upload API");
  });
});
