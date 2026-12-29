/**
 * Unit tests for PostStateMachine
 * Tests app/features/posts/state-machine/post-state-machine.server.ts
 */

import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";

// Mock dependencies
const { mockPrisma } = vi.hoisted(() => {
  const mockPrisma = {
    post: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
    postStateTransition: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
  };
  return { mockPrisma };
});

vi.mock("~/lib/prisma.server", () => ({
  prisma: mockPrisma,
}));

vi.mock("~/lib/metrics/business-metrics.server", () => ({
  recordPostStateTransition: vi.fn(),
}));

const { postReferenceCustodyEnabled, queuePostReferenceCustody } = vi.hoisted(
  () => ({
    postReferenceCustodyEnabled: vi.fn(),
    queuePostReferenceCustody: vi.fn(),
  })
);
vi.mock("~/features/posts/repositories/post-reference-custody.server", () => ({
  postReferenceCustodyEnabled,
  queuePostReferenceCustody,
}));

import { TEST_USER_ID, TEST_POST_ID } from "../../utils/test-helpers";

import { PostStateMachine } from "~/features/posts/state-machine/post-state-machine.server";
// recordPostStateTransition is commented out in implementation
// import { recordPostStateTransition } from "~/lib/metrics/business-metrics.server";
import { prisma } from "~/lib/prisma.server";

describe("PostStateMachine", () => {
  let stateMachine: PostStateMachine;

  beforeEach(() => {
    vi.clearAllMocks();

    postReferenceCustodyEnabled.mockReturnValue(false);
    stateMachine = new PostStateMachine();
  });

  afterEach(() => vi.unstubAllEnvs());

  describe("transition", () => {
    it.each(["SCHEDULED", "PUBLISHED"] as const)(
      "queues source custody on a %s metadata retry",
      async (state) => {
        postReferenceCustodyEnabled.mockReturnValue(true);
        const source = { currentState: state, quoteOfPostId: "source-post" };
        const tx = { post: { update: vi.fn().mockResolvedValue(source) } };
        mockPrisma.post.findUnique.mockResolvedValue({ currentState: state });
        mockPrisma.$transaction.mockImplementation(
          (run: (connection: typeof tx) => Promise<unknown>) => run(tx)
        );
        await stateMachine.transition(
          TEST_POST_ID,
          TEST_USER_ID,
          state,
          "retry",
          {
            additionalPostData: { caption: "Updated metadata" },
          }
        );
        expect(mockPrisma.post.update).not.toHaveBeenCalled();
        expect(queuePostReferenceCustody).toHaveBeenCalledWith(tx, source);
      }
    );

    it.each(["PUBLISHING", "PUBLISHED"])(
      "queues the trigger's kind-1 publication from %s",
      async (state) => {
        const eventId = "a".repeat(64);
        const tx = {
          post: {
            update: vi.fn().mockResolvedValue({
              currentState: "PUBLISHED",
              nostrEventId: eventId,
            }),
          },
          analyticsQueuePublication: {
            findUnique: vi.fn().mockResolvedValue({ eventId, kind: 1 }),
          },
          outboxEvent: { createMany: vi.fn(), create: vi.fn() },
          postStateTransition: { create: vi.fn() },
        };
        vi.stubEnv(
          "NOSTRMASH_CREATOR_CUSTODY_DATABASE_URL",
          "postgresql://test@localhost/test"
        );
        mockPrisma.post.findUnique.mockResolvedValue({ currentState: state });
        mockPrisma.$transaction.mockImplementation(
          (run: (connection: typeof tx) => Promise<unknown>) => run(tx)
        );
        await stateMachine.transition(
          TEST_POST_ID,
          TEST_USER_ID,
          "PUBLISHED",
          "sent",
          {
            additionalPostData: { nostrEventId: eventId },
          }
        );
        expect(tx.outboxEvent.createMany).toHaveBeenCalledWith({
          skipDuplicates: true,
          data: {
            eventType: "NOSTRMASH_POST_RETENTION",
            aggregateId: TEST_POST_ID,
            aggregateType: "Post",
            payload: { userId: TEST_USER_ID, scope: "creator", eventId },
            idempotencyKey: "creator-retention:" + TEST_USER_ID + ":" + eventId,
          },
        });
        expect(mockPrisma.post.update).not.toHaveBeenCalled();
      }
    );

    it("should transition a post successfully", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        currentState: "DRAFT",
      };

      (prisma.post.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockPost
      );
      (prisma.$transaction as ReturnType<typeof vi.fn>).mockImplementation(
        // eslint-disable-next-line @typescript-eslint/no-misused-promises -- Mock transaction callback
        async (callback) => {
          const tx = {
            post: {
              update: vi.fn().mockResolvedValue(mockPost),
            },
            postStateTransition: {
              create: vi.fn().mockResolvedValue({
                id: "transition-1",
                postId: TEST_POST_ID,
                fromState: "DRAFT",
                toState: "SCHEDULED",
                reason: "Post scheduled",
              }),
            },
          };
          // eslint-disable-next-line @typescript-eslint/no-unsafe-call -- Mock transaction callback
          return callback(tx);
        }
      );

      await stateMachine.transition(
        TEST_POST_ID,
        TEST_USER_ID,
        "SCHEDULED",
        "Post scheduled"
      );

      expect(prisma.post.findUnique).toHaveBeenCalledWith({
        where: { id: TEST_POST_ID, userId: TEST_USER_ID },
        select: { currentState: true },
      });
      expect(prisma.$transaction).toHaveBeenCalled();
      // recordPostStateTransition is currently commented out in implementation
      // expect(recordPostStateTransition).toHaveBeenCalledWith("DRAFT", "SCHEDULED");
    });

    it("should throw error if post not found", async () => {
      (prisma.post.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(
        null
      );

      await expect(
        stateMachine.transition(
          TEST_POST_ID,
          TEST_USER_ID,
          "SCHEDULED",
          "Post scheduled"
        )
      ).rejects.toThrow(
        `Post ${TEST_POST_ID} not found for user ${TEST_USER_ID}`
      );
    });

    it("should throw error for invalid transition", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        currentState: "SCHEDULED",
      };

      (prisma.post.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockPost
      );

      await expect(
        stateMachine.transition(
          TEST_POST_ID,
          TEST_USER_ID,
          "PUBLISHED",
          "Invalid transition"
        )
      ).rejects.toThrow(/Invalid transition from SCHEDULED to PUBLISHED/);
    });

    it("should throw when currentState is null (post not found for transition)", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        currentState: null,
      };

      (prisma.post.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockPost
      );

      await expect(
        stateMachine.transition(
          TEST_POST_ID,
          TEST_USER_ID,
          "SCHEDULED",
          "Post scheduled"
        )
      ).rejects.toThrow(
        `Post ${TEST_POST_ID} not found for user ${TEST_USER_ID}`
      );
    });

    it("should record transition in database", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        currentState: "SCHEDULED",
      };

      let transitionCreated = false;

      (prisma.post.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockPost
      );
      (prisma.$transaction as ReturnType<typeof vi.fn>).mockImplementation(
        // eslint-disable-next-line @typescript-eslint/no-misused-promises -- Mock transaction callback
        async (callback) => {
          const tx = {
            post: {
              update: vi.fn().mockResolvedValue(mockPost),
            },
            postStateTransition: {
              create: vi.fn().mockImplementation(async (data) => {
                transitionCreated = true;
                // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- Test mock data access
                expect(data.data.postId).toBe(TEST_POST_ID);
                // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- Test mock data access
                expect(data.data.fromState).toBe("SCHEDULED");
                // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- Test mock data access
                expect(data.data.toState).toBe("PUBLISHING");
                // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- Test mock data access
                expect(data.data.reason).toBe("Starting publish");
                return {
                  id: "transition-1",
                  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- Test mock data access
                  ...data.data,
                };
              }),
            },
          };
          // eslint-disable-next-line @typescript-eslint/no-unsafe-call -- Mock transaction callback
          return callback(tx);
        }
      );

      await stateMachine.transition(
        TEST_POST_ID,
        TEST_USER_ID,
        "PUBLISHING",
        "Starting publish"
      );

      expect(transitionCreated).toBe(true);
    });
  });

  describe("getStateHistory", () => {
    it("should return state transition history", async () => {
      const mockTransitions = [
        {
          id: "transition-1",
          postId: TEST_POST_ID,
          fromState: "DRAFT",
          toState: "SCHEDULED",
          reason: "Post scheduled",
          createdAt: new Date("2024-01-01T10:00:00Z"),
        },
        {
          id: "transition-2",
          postId: TEST_POST_ID,
          fromState: "SCHEDULED",
          toState: "PUBLISHING",
          reason: "Starting publish",
          createdAt: new Date("2024-01-01T11:00:00Z"),
        },
      ];

      (
        prisma.postStateTransition.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockTransitions);

      const history = await stateMachine.getStateHistory(TEST_POST_ID);

      expect(history).toHaveLength(2);
      expect(history[0]).toEqual({
        from: "DRAFT",
        to: "SCHEDULED",
        reason: "Post scheduled",
        timestamp: mockTransitions[0]?.createdAt,
      });
      expect(history[1]).toEqual({
        from: "SCHEDULED",
        to: "PUBLISHING",
        reason: "Starting publish",
        timestamp: mockTransitions[1]?.createdAt,
      });
      expect(prisma.postStateTransition.findMany).toHaveBeenCalledWith({
        where: { postId: TEST_POST_ID },
        orderBy: { createdAt: "desc" },
      });
    });

    it("should return empty array if no transitions exist", async () => {
      (
        prisma.postStateTransition.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue([]);

      const history = await stateMachine.getStateHistory(TEST_POST_ID);

      expect(history).toEqual([]);
    });
  });

  describe("getCurrentState", () => {
    it("should return current state of post", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        currentState: "SCHEDULED",
      };

      (prisma.post.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockPost
      );

      const state = await stateMachine.getCurrentState(TEST_POST_ID);

      expect(state).toBe("SCHEDULED");
      expect(prisma.post.findUnique).toHaveBeenCalledWith({
        where: { id: TEST_POST_ID },
        select: { currentState: true },
      });
    });

    it("should return DRAFT as default if currentState is null", async () => {
      const mockPost = {
        id: TEST_POST_ID,
        currentState: null,
      };

      (prisma.post.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(
        mockPost
      );

      const state = await stateMachine.getCurrentState(TEST_POST_ID);

      expect(state).toBe("DRAFT");
    });

    it("should return DRAFT if post not found", async () => {
      (prisma.post.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(
        null
      );

      const state = await stateMachine.getCurrentState(TEST_POST_ID);

      expect(state).toBe("DRAFT");
    });
  });
});
