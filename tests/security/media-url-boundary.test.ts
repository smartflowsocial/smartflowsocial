import { afterEach, describe, expect, it, vi } from "vitest";

import {
  blossomMediaUrl,
  inspectExternalBlossomObject,
} from "~/features/upload/services/media-url.server";
import { env } from "~/lib/env.server";

const digest = "d".repeat(64);
const settings = {
  provider: "BLOSSOM_CUSTOM" as const,
  customBlossomUrl: "https://blossom.example/library",
  enableMirrorBlossom: true,
  mirrorUploadUrls: ["https://mirror.example/photos"],
};

afterEach(() => vi.unstubAllGlobals());

describe("media provider trust boundary", () => {
  it("pairs a custom provider with its configured CDN and constrains mirror destinations", () => {
    const previous = env.BLOSSOM_COMPAT_CDN_BASES;
    env.BLOSSOM_COMPAT_CDN_BASES =
      "https://blossom.example/library=https://cdn.example/images";
    try {
      expect(
        blossomMediaUrl(
          `https://cdn.example/images/${digest}.png`,
          digest,
          "BLOSSOM_CUSTOM",
          settings
        )?.origin
      ).toBe("https://cdn.example");
      expect(
        blossomMediaUrl(
          `https://cdn.example/other/${digest}.png`,
          digest,
          "BLOSSOM_CUSTOM",
          settings
        )
      ).toBeNull();
      expect(
        blossomMediaUrl(
          `https://mirror.example/photos/${digest}.png`,
          digest,
          "BLOSSOM_MIRROR",
          settings
        )?.origin
      ).toBe("https://mirror.example");
      expect(
        blossomMediaUrl(
          `https://cdn.example/images/${digest}.png`,
          digest,
          "BLOSSOM_MIRROR",
          settings
        )
      ).toBeNull();
      expect(
        blossomMediaUrl(
          `https://mirror.example/photos/${digest}.png`,
          digest,
          "BLOSSOM_MIRROR",
          {
            ...settings,
            enableMirrorBlossom: false,
          }
        )
      ).toBeNull();
    } finally {
      env.BLOSSOM_COMPAT_CDN_BASES = previous;
    }
  });

  it("rejects provider redirects and invalid metadata without fetching the redirect target", async () => {
    const url = new URL(`https://blossom.example/library/${digest}.png`);
    const fetchResource = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://other.invalid/blob" },
        })
      )
      .mockResolvedValueOnce(
        new Response(null, { headers: { "content-type": "image/png" } })
      );
    vi.stubGlobal("fetch", fetchResource);
    await expect(inspectExternalBlossomObject(url)).resolves.toBeNull();
    expect(fetchResource).toHaveBeenCalledExactlyOnceWith(
      url.href,
      expect.objectContaining({ method: "HEAD", redirect: "manual" })
    );
    await expect(inspectExternalBlossomObject(url)).resolves.toBeNull();
  });
});
