/**
 * Unit tests for PublishLongFormNowUseCase
 * Tests app/features/posts/use-cases/publish-longform-now.use-case.server.ts
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock dependencies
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

const {
  mockAcquireLongFormPostPublishLease,
  mockReleaseLongFormPostPublishLease,
} = vi.hoisted(() => ({
  mockAcquireLongFormPostPublishLease: vi.fn(),
  mockReleaseLongFormPostPublishLease: vi.fn(),
}));
vi.mock("~/infra/publishing/publish-lease.server", () => ({
  acquireLongFormPostPublishLease: mockAcquireLongFormPostPublishLease,
  releaseLongFormPostPublishLease: mockReleaseLongFormPostPublishLease,
}));

vi.mock("~/lib/correlation-context.server", () => ({
  getCorrelationId: vi.fn((id) => id ?? "test-correlation-id"),
}));

const { mockPrisma } = vi.hoisted(() => {
  const mockLongFormPostUpdate = vi.fn().mockResolvedValue({});
  const mockLongFormPostStateTransitionCreate = vi.fn().mockResolvedValue({});
  const mockFindFirst = vi.fn();
  const mockPrisma = {
    longFormPost: {
      findUnique: vi.fn(),
      findFirst: mockFindFirst,
      update: mockLongFormPostUpdate,
    },
    $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        longFormPost: { update: mockLongFormPostUpdate },
        longFormPostStateTransition: {
          create: mockLongFormPostStateTransitionCreate,
        },
      };
      return fn(tx);
    }),
  };
  return { mockPrisma };
});

vi.mock("~/lib/prisma.server", () => ({
  prisma: mockPrisma,
}));

const mockTransition = vi.fn();
vi.mock("~/features/posts/server", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    LongFormPostStateMachine: class {
      transition = mockTransition;
    },
  };
});

const { mockSendPublishSuccessNotification } = vi.hoisted(() => ({
  mockSendPublishSuccessNotification: vi.fn(),
}));
vi.mock("~/infra/notifications/push-notification.server", () => ({
  sendPublishSuccessNotification: mockSendPublishSuccessNotification,
}));

import { createValidSignedEvent } from "../../utils/nostr-test-helpers";
import { TEST_USER_ID, TEST_POST_ID } from "../../utils/test-helpers";

import type * as PublicationDelivery from "~/features/posts/repositories/publication-delivery.server";
import { PublishLongFormNowUseCase } from "~/features/posts/server/longform";

describe("PublishLongFormNowUseCase", () => {
  let useCase: PublishLongFormNowUseCase;

  beforeEach(() => {
    vi.clearAllMocks();
    mockDeliver.mockImplementation(async (input, send) => {
      await send(vi.fn());
      return input.attemptId;
    });
    mockPublish.mockResolvedValue({ results: [] });
    mockTransition.mockResolvedValue(undefined);
    mockAcquireLongFormPostPublishLease.mockResolvedValue({
      lockId: "test-lock-id",
      expiresAt: new Date(Date.now() + 30_000),
    });
    (
      mockPrisma.longFormPost.findUnique as ReturnType<typeof vi.fn>
    ).mockResolvedValue({
      id: TEST_POST_ID,
      userId: TEST_USER_ID,
      currentState: "DRAFT",
    });
    // getLongFormPost uses findFirst; mock so real getLongFormPost works when not mocked at server level
    (
      mockPrisma.longFormPost.findFirst as ReturnType<typeof vi.fn>
    ).mockResolvedValue(null);
    useCase = new PublishLongFormNowUseCase();
  });

  describe("execute", () => {
    it("should publish a longform post successfully", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        title: "Test Title",
        queueType: { name: "Longform Queue" },
        currentState: "DRAFT",
      };

      const signedEvent = createValidSignedEvent({ content: "test" });

      const relays = ["wss://relay1.com", "wss://relay2.com"];

      (
        mockPrisma.longFormPost.findFirst as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPost);
      mockPublish.mockResolvedValue({ results: [] });

      await useCase.execute({
        postId: TEST_POST_ID,
        userId: TEST_USER_ID,
        signedEvent,
        relays,
      });

      expect(mockPrisma.longFormPost.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: TEST_POST_ID, userId: TEST_USER_ID },
        })
      );
      // State transitions now use LongFormPostStateMachine, not updateLongFormPostStatus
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
      expect(mockSendPublishSuccessNotification).toHaveBeenCalledWith(
        TEST_USER_ID,
        TEST_POST_ID,
        expect.any(String),
        {
          isLongForm: true,
          source: "immediate",
          queueName: "Longform Queue",
        }
      );
    });

    it("should throw error if post not found", async () => {
      (
        mockPrisma.longFormPost.findFirst as ReturnType<typeof vi.fn>
      ).mockResolvedValue(null);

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
        `Long form post ${TEST_POST_ID} not found for user ${TEST_USER_ID}`
      );
    });

    it("should skip publish when post is already PUBLISHED with a recorded publishAttemptId (real duplicate)", async () => {
      // A real prior publish leaves both `currentState: "PUBLISHED"` AND
      // `publishAttemptId` set (written atomically in the PUBLISHED transition).
      // Only that combination should short-circuit a re-entry.
      (
        mockPrisma.longFormPost.findFirst as ReturnType<typeof vi.fn>
      ).mockResolvedValue({
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        title: "Test Title",
        currentState: "PUBLISHED",
        publishAttemptId: "prior-attempt-id",
      });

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
      ).resolves.toBeUndefined();

      expect(mockPublish).not.toHaveBeenCalled();
    });

    it("should still publish when currentState is PUBLISHED but publishAttemptId is missing (regression: pre-marked PUBLISHED must not silently skip)", async () => {
      // Regression for the bug where CreateLongFormPostUseCase pre-set
      // currentState to PUBLISHED before this use case ran, causing the
      // very first publish to be treated as a duplicate and skipped  -  the
      // event never reached any relay yet the UI showed "Published".
      (
        mockPrisma.longFormPost.findFirst as ReturnType<typeof vi.fn>
      ).mockResolvedValue({
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        title: "Test Title",
        currentState: "PUBLISHED",
        publishAttemptId: null,
      });

      const signedEvent = createValidSignedEvent({ content: "test" });
      mockPublish.mockResolvedValue({
        results: [{ relay: "wss://relay1.com", ok: true }],
      });

      await useCase.execute({
        postId: TEST_POST_ID,
        userId: TEST_USER_ID,
        signedEvent,
        relays: ["wss://relay1.com"],
      });

      expect(mockPublish).toHaveBeenCalledTimes(1);
    });

    it("should use correlation ID if provided", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        title: "Test Title",
        currentState: "DRAFT",
      };

      const signedEvent = createValidSignedEvent({ content: "test" });

      (
        mockPrisma.longFormPost.findFirst as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPost);
      mockPublish.mockResolvedValue({ results: [] });

      await useCase.execute({
        postId: TEST_POST_ID,
        userId: TEST_USER_ID,
        signedEvent,
        relays: ["wss://relay1.com"],
        correlationId: "custom-correlation-id",
      });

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

    it("should handle publish failure", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        userId: TEST_USER_ID,
        title: "Test Title",
        currentState: "DRAFT",
      };

      const signedEvent = createValidSignedEvent({ content: "test" });

      const publishError = new Error("Publish failed");

      (
        mockPrisma.longFormPost.findFirst as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPost);
      mockPublish.mockRejectedValue(publishError);

      await expect(
        useCase.execute({
          postId: TEST_POST_ID,
          userId: TEST_USER_ID,
          signedEvent,
          relays: ["wss://relay1.com"],
        })
      ).rejects.toThrow("Publish failed");
    });
  });
});
