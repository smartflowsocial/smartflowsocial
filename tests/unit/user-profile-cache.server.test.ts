import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const services = vi.hoisted(() => ({
  connectToPrimalCache: vi.fn(),
  getJsonFromRedis: vi.fn(),
  getOrSetJson: vi.fn(),
  setJsonInRedis: vi.fn(),
}));

vi.mock("~/features/cache/primalCache.server", () => ({
  connectToPrimalCache: services.connectToPrimalCache,
}));
vi.mock("~/lib/redis-cache.server", () => ({
  buildCacheKey: () => "test-profile-key",
  getJsonFromRedis: services.getJsonFromRedis,
  getOrSetJson: services.getOrSetJson,
  setJsonInRedis: services.setJsonInRedis,
}));

import {
  getUserProfileWithCache,
  readUserProfileWithCache,
} from "~/features/user/services/user-profile-cache.server";

describe("giveaway profile cache read provenance", () => {
  const data = [["EVENT", "profile", { kind: 0, content: "{}" }]];

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    services.connectToPrimalCache.mockResolvedValue(data);
    services.getJsonFromRedis.mockResolvedValue({ hit: false });
    services.getOrSetJson.mockImplementation(
      ({ compute }: { compute: () => Promise<unknown> }) => compute()
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("identifies a lookup from this call without changing the existing cache API", async () => {
    await expect(readUserProfileWithCache("author")).resolves.toEqual({
      data,
      fromCurrentLookup: true,
    });
    expect(services.connectToPrimalCache).toHaveBeenCalledExactlyOnceWith(
      "user_profile",
      { pubkey: "author" }
    );
    await expect(getUserProfileWithCache("author")).resolves.toEqual(data);
  });

  it("does not identify outer cache hits or concurrently populated results as new lookups", async () => {
    const stored = { data, cachedAt: Date.now() };
    services.getJsonFromRedis.mockResolvedValueOnce({
      hit: true,
      value: stored,
    });
    services.getOrSetJson.mockResolvedValueOnce(stored);
    await expect(readUserProfileWithCache("cached")).resolves.toEqual({
      data,
      fromCurrentLookup: false,
    });
    await expect(
      readUserProfileWithCache("populated-in-flight")
    ).resolves.toEqual({
      data,
      fromCurrentLookup: false,
    });
    expect(services.connectToPrimalCache).not.toHaveBeenCalled();
  });
});
