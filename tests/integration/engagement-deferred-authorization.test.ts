import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";
import { RouterContextProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireSession } from "~/features/auth/auth.server";
import { createDeferredEngagementAction } from "~/features/engagement";
import { getQueueTypeByIdForUser } from "~/features/user";
import { action } from "~/routes/api.engagement.defer-action";

vi.mock("~/features/auth/auth.server", () => ({ requireSession: vi.fn() }));
vi.mock("~/features/engagement", () => ({
  createDeferredEngagementAction: vi.fn(),
}));
vi.mock("~/features/user", () => ({ getQueueTypeByIdForUser: vi.fn() }));

const origin = "http://localhost:3000";
const accountKey = generateSecretKey();
const eventId = "a".repeat(64);

function proof(key = accountKey) {
  return finalizeEvent(
    {
      kind: 1,
      created_at: Math.floor(Date.now() / 1000),
      tags: [["e", eventId]],
      content: "Local fixture",
    },
    key
  );
}

function request(body: Record<string, unknown>, requestOrigin = origin) {
  const url = new URL("/api/engagement/defer-action", origin);
  return action({
    request: new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json", origin: requestOrigin },
      body: JSON.stringify({
        eventId,
        actionType: "reply",
        mode: "schedule",
        ...body,
      }),
    }),
    url,
    params: {},
    context: new RouterContextProvider(),
    pattern: "/api/engagement/defer-action",
  });
}

describe("deferred engagement authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireSession).mockResolvedValue({
      userId: "fixture-user",
      pubkey: getPublicKey(accountKey),
      sessionId: "fixture-session",
    });
    vi.mocked(createDeferredEngagementAction).mockResolvedValue({
      postId: "fixture-post",
      deepLink: "/fixture",
      state: "SCHEDULED",
    });
  });

  it("accepts a valid event signed by the active account", async () => {
    expect((await request({ signedEvent: proof() })).status).toBe(200);
    expect(createDeferredEngagementAction).toHaveBeenCalledOnce();
  });

  it("rejects a valid event from a different signer and a tampered event", async () => {
    expect(
      (await request({ signedEvent: proof(generateSecretKey()) })).status
    ).toBe(403);
    expect(
      (await request({ signedEvent: { ...proof(), content: "Modified" } }))
        .status
    ).toBe(400);
    expect(createDeferredEngagementAction).not.toHaveBeenCalled();
  });

  it("rejects an unavailable queue for both drafts and scheduled actions", async () => {
    vi.mocked(getQueueTypeByIdForUser).mockResolvedValue(null);
    for (const mode of ["draft", "schedule"]) {
      expect(
        (
          await request({
            mode,
            signedEvent: proof(),
            queueTypeId: "unavailable-queue",
          })
        ).status
      ).toBe(404);
    }
    expect(getQueueTypeByIdForUser).toHaveBeenCalledWith(
      "fixture-user",
      "unavailable-queue"
    );
    expect(createDeferredEngagementAction).not.toHaveBeenCalled();
  });

  it("rejects cross-origin writes before authorization or mutation", async () => {
    expect(
      (await request({ signedEvent: proof() }, "https://other.example.test"))
        .status
    ).toBe(403);
    expect(requireSession).not.toHaveBeenCalled();
    expect(createDeferredEngagementAction).not.toHaveBeenCalled();
  });
});
