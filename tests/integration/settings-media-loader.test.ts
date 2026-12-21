import { setImmediate } from "node:timers/promises";

import { RouterContextProvider, redirect } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireUserId } from "~/features/auth/auth.server";
import { requireAnySubscription } from "~/features/payments";
import { getMediaAggregateForUser, listMediaForUser } from "~/features/upload";
import { loader } from "~/routes/dashboard.settings.media";

vi.mock("~/features/auth/auth.server", () => ({
  requireUserId: vi.fn(),
}));

vi.mock("~/features/payments", () => ({
  requireAnySubscription: vi.fn(),
  getSubscriptionData: vi.fn().mockResolvedValue({ currentSubscription: null }),
}));

vi.mock("~/features/upload", () => ({
  deleteMediaById: vi.fn(),
  deleteRemoteBlossomObject: vi.fn(),
  findMediaByIdForUser: vi.fn(),
  getMediaAggregateForUser: vi.fn(),
  listMediaForUser: vi.fn(),
}));

function mediaLoaderArgs() {
  const url = new URL("https://example.test/dashboard/settings/media");
  return {
    request: new Request(url),
    url,
    params: {},
    context: new RouterContextProvider(),
    pattern: "/dashboard/settings/media",
  };
}

describe("media settings loader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("finishes session validation before starting deferred data", async () => {
    const signIn = redirect("/login");
    vi.mocked(requireUserId).mockRejectedValueOnce(signIn);

    await expect(loader(mediaLoaderArgs())).rejects.toBe(signIn);
    expect(requireAnySubscription).not.toHaveBeenCalled();
    expect(listMediaForUser).not.toHaveBeenCalled();
    expect(getMediaAggregateForUser).not.toHaveBeenCalled();
  });

  it("preserves authorized streaming and observes a data failure", async () => {
    vi.mocked(requireUserId).mockResolvedValueOnce("fixture-user");
    const failure = new Error("Media list unavailable");
    vi.mocked(listMediaForUser).mockImplementationOnce(async () => {
      await setImmediate();
      throw failure;
    });

    const result = await loader(mediaLoaderArgs());
    expect(requireAnySubscription).toHaveBeenCalledWith("fixture-user");
    expect(listMediaForUser).toHaveBeenCalledWith("fixture-user", {
      skip: 0,
      take: 50,
      provider: "BLOSSOM_SFS",
    });

    await expect(result.mediaSettings).rejects.toBe(failure);
  });
});
