/**
 * Integration tests for link preview API route
 *
 * Tests the API endpoint in app/routes/api.link-preview.tsx
 */

import { RouterContextProvider } from "react-router";
import { describe, it, expect, vi, beforeEach } from "vitest";
// Mock global fetch
global.fetch = vi.fn();

import { asRouteResponse } from "../utils/action-test-helpers";

import { loader } from "~/routes/api.link-preview";
const { getUserId } = vi.hoisted(() => ({
  getUserId: vi.fn(
    async (_request: Request): Promise<string | null> => "preview-user"
  ),
}));
vi.mock("~/features/auth/session.server", () => ({ getUserId }));

describe("API: Link Preview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Successful Requests", () => {
    it("should extract title, description, and image from HTML", async () => {
      const mockHtml = `
        <html>
          <head>
            <title>Test Page Title</title>
            <meta name="description" content="Test page description">
            <meta property="og:image" content="https://example.com/image.jpg">
          </head>
          <body>Content</body>
        </html>
      `;

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        new Response(mockHtml)
      );

      const request = new Request(
        "http://localhost:3000/api/link-preview?url=https://example.com"
      );

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as {
              success?: unknown;
              meta?: {
                title?: string;
                description?: string;
                image?: { url?: string };
              };
            })
          : {};

      expect(global.fetch).toHaveBeenCalledWith(
        "https://example.com/",
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- Jest expect matchers have complex types
          headers: expect.objectContaining({
            "User-Agent": "Mozilla/5.0 (compatible; LinkPreview/1.0)",
          }),
        })
      );
      expect(data).toEqual({
        success: 1,
        meta: {
          title: "Test Page Title",
          description: "Test page description",
          image: {
            url: "https://example.com/image.jpg",
          },
        },
      });
    });

    it("should handle missing meta tags gracefully", async () => {
      const mockHtml = `<html><head><title>Title Only</title></head></html>`;

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        new Response(mockHtml)
      );

      const request = new Request(
        "http://localhost:3000/api/link-preview?url=https://example.com"
      );

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as {
              success?: unknown;
              meta?: {
                title?: string;
                description?: string;
                image?: { url?: string };
              };
            })
          : {};

      expect(data).toEqual({
        success: 1,
        meta: {
          title: "Title Only",
          description: "",
          image: {
            url: "",
          },
        },
      });
    });

    it("should handle description in reverse order meta tag", async () => {
      const mockHtml = `
        <html>
          <head>
            <meta content="Description text" name="description">
          </head>
        </html>
      `;

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        new Response(mockHtml)
      );

      const request = new Request(
        "http://localhost:3000/api/link-preview?url=https://example.com"
      );

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as {
              success?: unknown;
              meta?: {
                title?: string;
                description?: string;
                image?: { url?: string };
              };
            })
          : {};
      const meta =
        data.meta && typeof data.meta === "object" && !Array.isArray(data.meta)
          ? (data.meta as { description?: string })
          : {};

      expect(meta.description).toBe("Description text");
    });

    it("should handle og:image in reverse order meta tag", async () => {
      const mockHtml = `
        <html>
          <head>
            <meta content="https://example.com/image.jpg" property="og:image">
          </head>
        </html>
      `;

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        new Response(mockHtml)
      );

      const request = new Request(
        "http://localhost:3000/api/link-preview?url=https://example.com"
      );

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as {
              success?: unknown;
              meta?: {
                title?: string;
                description?: string;
                image?: { url?: string };
              };
            })
          : {};
      const meta =
        data.meta && typeof data.meta === "object" && !Array.isArray(data.meta)
          ? (data.meta as { image?: { url?: string } })
          : {};
      const image =
        meta.image &&
        typeof meta.image === "object" &&
        !Array.isArray(meta.image)
          ? meta.image
          : {};

      expect(image.url).toBe("https://example.com/image.jpg");
    });

    it("should trim extracted values", async () => {
      const mockHtml = `
        <html>
          <head>
            <title>  Title with spaces  </title>
            <meta name="description" content="  Description with spaces  ">
          </head>
        </html>
      `;

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        new Response(mockHtml)
      );

      const request = new Request(
        "http://localhost:3000/api/link-preview?url=https://example.com"
      );

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as {
              success?: unknown;
              meta?: {
                title?: string;
                description?: string;
                image?: { url?: string };
              };
            })
          : {};
      const meta =
        data.meta && typeof data.meta === "object" && !Array.isArray(data.meta)
          ? (data.meta as { title?: string; description?: string })
          : {};

      expect(meta.title).toBe("Title with spaces");
      expect(meta.description).toBe("Description with spaces");
    });
  });

  describe("Error Handling", () => {
    it("should return validation error when url parameter is missing", async () => {
      const request = new Request("http://localhost:3000/api/link-preview");

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as { success?: unknown; error?: unknown })
          : {};

      expect(responseObj.status).toBe(400);
      const success =
        typeof data.success === "boolean"
          ? data.success
          : data.success === 0 || data.success === false;
      expect(success).toBe(false);
      expect(data.error).toBeDefined();
    });

    it("should return validation error for invalid URL format", async () => {
      const request = new Request(
        "http://localhost:3000/api/link-preview?url=not-a-url"
      );

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as { success?: unknown; error?: unknown })
          : {};

      expect(responseObj.status).toBe(400);
      const success =
        typeof data.success === "boolean"
          ? data.success
          : data.success === 0 || data.success === false;
      expect(success).toBe(false);
    });

    it("should return validation error for non-http/https URLs", async () => {
      const request = new Request(
        "http://localhost:3000/api/link-preview?url=ftp://example.com"
      );

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as { success?: unknown; error?: unknown })
          : {};

      expect(responseObj.status).toBe(400);
      const success =
        typeof data.success === "boolean"
          ? data.success
          : data.success === 0 || data.success === false;
      expect(success).toBe(false);
    });

    it("should handle fetch connection errors", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("Network error")
      );

      const request = new Request(
        "http://localhost:3000/api/link-preview?url=https://example.com"
      );

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as { success?: unknown; error?: unknown })
          : {};

      expect(responseObj.status).toBe(502);
      const success =
        typeof data.success === "boolean"
          ? data.success
          : data.success === 0 || data.success === false;
      expect(success).toBe(false);
      expect(data.error).toBeDefined();
    });

    it("should handle fetch timeout", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("Timeout")
      );

      const request = new Request(
        "http://localhost:3000/api/link-preview?url=https://example.com"
      );

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as { success?: unknown; error?: unknown })
          : {};

      expect(responseObj.status).toBe(502);
      const success =
        typeof data.success === "boolean"
          ? data.success
          : data.success === 0 || data.success === false;
      expect(success).toBe(false);
    });

    it("should handle non-ok HTTP responses", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        new Response(null, { status: 404, statusText: "Not Found" })
      );

      const request = new Request(
        "http://localhost:3000/api/link-preview?url=https://example.com/404"
      );

      const response = await loader({
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      });
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as { success?: unknown; error?: unknown })
          : {};

      expect(responseObj.status).toBe(404);
      const success =
        typeof data.success === "boolean"
          ? data.success
          : data.success === 0 || data.success === false;
      expect(success).toBe(false);
    });

    it("should handle 5xx errors as 502", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        new Response(null, { status: 500, statusText: "Internal Server Error" })
      );

      const request = new Request(
        "http://localhost:3000/api/link-preview?url=https://example.com"
      );

      interface LoaderArgs {
        request: Request;
        params: Record<string, string | undefined>;
        context: RouterContextProvider;
        url: URL;
        pattern: string;
      }
      const loaderArgs: LoaderArgs = {
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      };
      const response = await loader(loaderArgs);
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as {
              success?: unknown;
              meta?: {
                title?: string;
                description?: string;
                image?: { url?: string };
              };
            })
          : {};

      expect(responseObj.status).toBe(502);
      expect(data.success).toBe(false);
    });

    it("should handle response text read errors", async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error("Read error"));
        },
      });
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        new Response(stream)
      );

      const request = new Request(
        "http://localhost:3000/api/link-preview?url=https://example.com"
      );

      interface LoaderArgs {
        request: Request;
        params: Record<string, string | undefined>;
        context: RouterContextProvider;
        url: URL;
        pattern: string;
      }
      const loaderArgs: LoaderArgs = {
        request,
        params: {},
        context: new RouterContextProvider(),
        url: new URL(request.url),
        pattern: "*",
      };
      const response = await loader(loaderArgs);
      const responseObj = await asRouteResponse(response);
      const dataRaw: unknown = await responseObj.json();
      const data =
        dataRaw && typeof dataRaw === "object" && !Array.isArray(dataRaw)
          ? (dataRaw as {
              success?: unknown;
              meta?: {
                title?: string;
                description?: string;
                image?: { url?: string };
              };
            })
          : {};

      expect(responseObj.status).toBe(502);
      expect(data.success).toBe(false);
    });
  });
});
