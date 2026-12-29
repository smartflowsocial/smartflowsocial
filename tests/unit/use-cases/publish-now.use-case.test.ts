/**
 * Unit tests for PublishNowUseCase
 * Tests app/features/posts/use-cases/publish-now.use-case.server.ts
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock dependencies (single mock so all used exports are available)
vi.mock("~/features/posts/server", () => ({
  getPostById: vi.fn(),
}));

const mockSyncBlastrBeforePublish = vi.hoisted(() => vi.fn());
vi.mock("~/infra/blastr/entitlement-sync.server", () => ({
  syncBlastrEntitlementBeforePublish: mockSyncBlastrBeforePublish,
}));

const { mockDeliver } = vi.hoisted(() => ({
  mockDeliver: vi.fn<typeof PublicationDelivery.deliverPublication>(),
}));
vi.mock(
  "~/features/posts/repositories/publication-delivery.server",
  async (importOriginal) => ({
    ...(await importOriginal<typeof PublicationDelivery>()),
    deliverPublication: mockDeliver,
    mayFailPublication: vi.fn(async () => true),
  })
);

const mockPublish = vi.fn();
vi.mock("~/infra/publishers/nostr-publisher.server", () => ({
  getNostrPublisher: vi.fn(() => ({
    publish: mockPublish,
  })),
}));

const { mockAcquirePostPublishLease, mockReleasePostPublishLease } = vi.hoisted(
  () => ({
    mockAcquirePostPublishLease: vi.fn(),
    mockReleasePostPublishLease: vi.fn(),
  })
);
vi.mock("~/infra/publishing/publish-lease.server", () => ({
  acquirePostPublishLease: mockAcquirePostPublishLease,
  releasePostPublishLease: mockReleasePostPublishLease,
}));

const mockTransition = vi.fn();
vi.mock("~/features/posts/state-machine/post-state-machine.server", () => ({
  PostStateMachine: class {
    transition = mockTransition;
  },
}));

const { mockSendPublishSuccessNotification } = vi.hoisted(() => ({
  mockSendPublishSuccessNotification: vi.fn(),
}));
vi.mock("~/infra/notifications/push-notification.server", () => ({
  sendPublishSuccessNotification: mockSendPublishSuccessNotification,
}));

vi.mock("~/lib/correlation-context.server", () => ({
  getCorrelationId: vi.fn((id) => id ?? "test-correlation-id"),
}));

vi.mock("~/lib/error-logger.server", () => ({
  logInfo: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("~/lib/metrics/business-metrics.server", () => ({
  recordPostPublished: vi.fn(),
  recordPostPublishFailed: vi.fn(),
}));

vi.mock("~/lib/metrics/performance-metrics.server", () => ({
  recordPublishLatency: vi.fn(),
}));

import {
  TEST_USER_ID,
  TEST_POST_ID,
  createValidSignedEvent,
} from "../../utils/test-helpers";

import { PublishNowUseCase } from "~/features/posts/publishing/index.server";
import type * as PublicationDelivery from "~/features/posts/repositories/publication-delivery.server";
import { getPostById } from "~/features/posts/server";
import {
  recordPostPublished,
  recordPostPublishFailed,
} from "~/lib/metrics/business-metrics.server";
import { recordPublishLatency } from "~/lib/metrics/performance-metrics.server";

describe("PublishNowUseCase", () => {
  let useCase: PublishNowUseCase;

  beforeEach(() => {
    vi.clearAllMocks();
    mockDeliver.mockImplementation(async (input, send) => {
      await send(vi.fn());
      return input.attemptId;
    });
    mockTransition.mockResolvedValue(undefined);
    mockPublish.mockResolvedValue({ results: [] });
    mockSyncBlastrBeforePublish.mockResolvedValue(undefined);
    mockAcquirePostPublishLease.mockResolvedValue({
      lockId: "test-lock-id",
      expiresAt: new Date(Date.now() + 30_000),
    });
    useCase = new PublishNowUseCase();
  });

  describe("execute", () => {
    it("should publish a post successfully", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        postType: "IMAGE",
        postKind: "POST",
        queueType: { name: "Growth Queue" },
        currentState: "DRAFT",
      };

      const signedEvent = createValidSignedEvent({ content: "test" });

      const relays = ["wss://relay1.com", "wss://relay2.com"];

      (getPostById as ReturnType<typeof vi.fn>).mockResolvedValue(mockPost);
      mockPublish.mockResolvedValue({
        results: [
          { relay: "wss://relay1.com", ok: true },
          { relay: "wss://relay2.com", ok: true },
        ],
      });

      await useCase.execute({
        postId: TEST_POST_ID,
        userId: TEST_USER_ID,
        signedEvent,
        relays,
      });

      expect(mockSyncBlastrBeforePublish).toHaveBeenCalledWith(
        TEST_USER_ID,
        relays
      );
      const syncOrder = mockSyncBlastrBeforePublish.mock.invocationCallOrder[0];
      const publishOrder = mockPublish.mock.invocationCallOrder[0];
      expect(syncOrder).toEqual(expect.any(Number));
      expect(publishOrder).toEqual(expect.any(Number));
      if (syncOrder === undefined || publishOrder === undefined) {
        throw new Error("publish did not record call order");
      }
      expect(syncOrder).toBeLessThan(publishOrder);

      expect(getPostById).toHaveBeenCalledWith({
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
      });
      expect(mockTransition).toHaveBeenCalledWith(
        TEST_POST_ID,
        TEST_USER_ID,
        "PUBLISHING",
        "Publishing post immediately"
      );
      // State transitions now use PostStateMachine, not updatePostStatus
      // finalizeEvent adds Symbol(verified) property, so check specific properties
      expect(mockPublish).toHaveBeenCalledWith(
        expect.objectContaining({
          id: signedEvent.id,
          pubkey: signedEvent.pubkey,
          kind: signedEvent.kind,
          content: signedEvent.content,
        }),
        relays,
        expect.any(String),
        undefined,
        expect.any(Function)
      );
      const delivery = mockDeliver.mock.calls[0]?.[0];
      expect(delivery?.postId).toBe(TEST_POST_ID);
      expect(delivery?.userId).toBe(TEST_USER_ID);
      expect(delivery?.event.id).toBe(signedEvent.id);
      expect(recordPostPublished).toHaveBeenCalledWith("IMAGE", "immediate");
      expect(recordPublishLatency).toHaveBeenCalled();
      expect(mockSendPublishSuccessNotification).toHaveBeenCalledWith(
        TEST_USER_ID,
        TEST_POST_ID,
        expect.any(String),
        {
          isLongForm: false,
          source: "immediate",
          postKind: "POST",
          queueName: null,
        }
      );
    });

    it("should throw error if post not found", async () => {
      (getPostById as ReturnType<typeof vi.fn>).mockResolvedValue(null);

      await expect(
        useCase.execute({
          postId: TEST_POST_ID,
          userId: TEST_USER_ID,
          signedEvent: {
            id: "event-123",
            pubkey: "test-pubkey",
            created_at: Math.floor(Date.now() / 1000),
            kind: 1,
            content: "test",
            tags: [],
            sig: "test-sig",
          },
          relays: ["wss://relay1.com"],
        })
      ).rejects.toThrow(
        `Post ${TEST_POST_ID} not found for user ${TEST_USER_ID}`
      );
    });

    it("should return without throwing when post already published with the same signed event id (idempotent)", async () => {
      const sameEventId = "event-123";
      const mockPost = {
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        postType: "IMAGE",
        currentState: "PUBLISHED",
        nostrEventId: sameEventId,
      };

      (getPostById as ReturnType<typeof vi.fn>).mockResolvedValue(mockPost);

      await expect(
        useCase.execute({
          postId: TEST_POST_ID,
          userId: TEST_USER_ID,
          signedEvent: {
            id: sameEventId,
            pubkey: "test-pubkey",
            created_at: Math.floor(Date.now() / 1000),
            kind: 1,
            content: "test",
            tags: [],
            sig: "test-sig",
          },
          relays: ["wss://relay1.com"],
        })
      ).resolves.toBeUndefined();

      expect(mockPublish).not.toHaveBeenCalled();
    });

    it("should throw PublishEventMismatchError when an already-PUBLISHED post receives a different signed event", async () => {
      // Regression test for the cold-restart silent-success bug: creation
      // idempotency matched a historic Post and the caller's brand-new signed
      // event would otherwise be dropped without ever reaching the publisher.
      const mockPost = {
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        postType: "TEXT",
        currentState: "PUBLISHED",
        nostrEventId: "event-historic",
      };

      (getPostById as ReturnType<typeof vi.fn>).mockResolvedValue(mockPost);

      await expect(
        useCase.execute({
          postId: TEST_POST_ID,
          userId: TEST_USER_ID,
          signedEvent: {
            id: "event-fresh",
            pubkey: "test-pubkey",
            created_at: Math.floor(Date.now() / 1000),
            kind: 1,
            content: "test",
            tags: [],
            sig: "test-sig",
          },
          relays: ["wss://relay1.com"],
        })
      ).rejects.toMatchObject({
        name: "PublishEventMismatchError",
        postId: TEST_POST_ID,
        existingEventId: "event-historic",
        attemptedEventId: "event-fresh",
      });

      expect(mockPublish).not.toHaveBeenCalled();
    });

    it("should handle publish failure and transition to FAILED", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        postType: "TEXT",
        currentState: "DRAFT",
      };

      const signedEvent = createValidSignedEvent({ content: "test" });

      const publishError = new Error("Publish failed");

      (getPostById as ReturnType<typeof vi.fn>).mockResolvedValue(mockPost);
      mockPublish.mockRejectedValue(publishError);

      await expect(
        useCase.execute({
          postId: TEST_POST_ID,
          userId: TEST_USER_ID,
          signedEvent,
          relays: ["wss://relay1.com"],
        })
      ).rejects.toThrow("Publish failed");

      expect(mockTransition).toHaveBeenCalledWith(
        TEST_POST_ID,
        TEST_USER_ID,
        "FAILED",
        expect.stringContaining("could not publish"),
        expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- Jest expect matchers have complex types
          additionalPostData: expect.objectContaining({
            publishingLockId: null,
            publishingLockExpiresAt: null,
          }),
        })
      );
      expect(recordPostPublishFailed).toHaveBeenCalledWith(
        "TEXT",
        "immediate",
        "Error"
      );
      expect(recordPublishLatency).toHaveBeenCalled();
    });

    it("reports an in-flight publish as pending on a lease miss", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        postType: "TEXT",
        currentState: "PUBLISHING",
      };

      (getPostById as ReturnType<typeof vi.fn>).mockResolvedValue(mockPost);
      mockAcquirePostPublishLease.mockResolvedValue(null);

      await expect(
        useCase.execute({
          postId: TEST_POST_ID,
          userId: TEST_USER_ID,
          signedEvent: createValidSignedEvent({ content: "test" }),
          relays: ["wss://relay1.com"],
        })
      ).rejects.toThrow("Delivery is unconfirmed");

      expect(mockTransition).toHaveBeenCalledWith(
        TEST_POST_ID,
        TEST_USER_ID,
        "PUBLISHING",
        "Publishing post immediately"
      );
      expect(mockTransition).not.toHaveBeenCalledWith(
        TEST_POST_ID,
        TEST_USER_ID,
        "FAILED",
        expect.any(String),
        expect.anything()
      );
    });

    it("should use correlation ID if provided", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        postType: "IMAGE",
        currentState: "DRAFT",
      };

      const signedEvent = createValidSignedEvent({ content: "test" });

      (getPostById as ReturnType<typeof vi.fn>).mockResolvedValue(mockPost);
      mockPublish.mockResolvedValue({
        results: [{ relay: "wss://relay1.com", ok: true }],
      });

      await useCase.execute({
        postId: TEST_POST_ID,
        userId: TEST_USER_ID,
        signedEvent,
        relays: ["wss://relay1.com"],
        correlationId: "custom-correlation-id",
      });

      // State transitions now use PostStateMachine, not updatePostStatus
      // finalizeEvent adds Symbol(verified) property, so we check the call with expect.any(Object)
      expect(mockPublish).toHaveBeenCalledWith(
        expect.objectContaining({
          id: signedEvent.id,
          pubkey: signedEvent.pubkey,
          kind: signedEvent.kind,
          content: signedEvent.content,
        }),
        ["wss://relay1.com"],
        "custom-correlation-id",
        undefined,
        expect.any(Function)
      );
    });

    it("should handle state transition failure during publish", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        postType: "TEXT",
        currentState: "DRAFT",
      };

      const signedEvent = createValidSignedEvent({ content: "test" });

      (getPostById as ReturnType<typeof vi.fn>).mockResolvedValue(mockPost);
      mockPublish.mockResolvedValue({
        results: [{ relay: "wss://relay1.com", ok: true }],
      });
      const { PublicationOutcomePendingError } =
        await import("~/infra/publishers/publish-outcome");
      mockDeliver.mockRejectedValueOnce(
        new PublicationOutcomePendingError(true)
      );

      await expect(
        useCase.execute({
          postId: TEST_POST_ID,
          userId: TEST_USER_ID,
          signedEvent,
          relays: ["wss://relay1.com"],
        })
      ).rejects.toMatchObject({ accepted: true });
      expect(mockTransition).not.toHaveBeenCalledWith(
        TEST_POST_ID,
        TEST_USER_ID,
        "FAILED",
        expect.anything(),
        expect.anything()
      );
    });
  });
});
