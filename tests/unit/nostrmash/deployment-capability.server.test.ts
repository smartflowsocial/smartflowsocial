import { afterEach, describe, expect, it, vi } from "vitest";

import { readCreatorDeploymentCapability } from "~/features/nostrmash/deployment-capability.server";

afterEach(() => vi.unstubAllGlobals());

describe("creator analytics deployment capability", () => {
  it.each([
    ["supported", "unknown"],
    ["supported", "partial"],
    ["supported", "outside_retained_window"],
    ["supported", "empty"],
    ["unsupported", "unknown"],
  ])("keeps the explicit %s / %s outcome", async (support, coverage) => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        version: 1,
        applied_policy: "legacy",
        features: { creator_analytics: { support, coverage } },
      })
    );
    vi.stubGlobal("fetch", fetch);
    await expect(readCreatorDeploymentCapability()).resolves.toEqual({
      support,
      coverage,
    });
    expect(fetch.mock.calls[0]?.[0]).toMatch(/\/api\/v1\/capabilities$/);
  });

  it.each([
    [404, "unknown"],
    [429, "temporarily_unavailable"],
    [503, "temporarily_unavailable"],
  ])("separates status %s from empty coverage", async (status, support) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("", { status }))
    );
    await expect(readCreatorDeploymentCapability()).resolves.toEqual({
      support,
      coverage: "unknown",
    });
  });
});
