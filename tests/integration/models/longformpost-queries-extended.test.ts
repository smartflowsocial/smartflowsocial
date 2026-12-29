/**
 * Integration tests for additional longform post queries
 * Tests app/features/posts/data longformpost query functions (extended)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock Prisma
vi.mock("~/lib/prisma.server", () => {
  interface Tx {
    longFormPost: {
      findMany: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      delete: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
    longFormPostStateTransition: {
      create: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
    };
    outboxEvent: {
      create: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  }

  const prisma: Tx = {
    longFormPost: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      delete: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    longFormPostStateTransition: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
    outboxEvent: {
      create: vi.fn().mockResolvedValue({}),
    },
    $transaction: vi.fn(async (fn: (tx: Tx) => Promise<unknown>) => fn(prisma)),
  };
  return { prisma };
});

import { TEST_USER_ID, TEST_LONGFORM_ID } from "../../utils/test-helpers";

import {
  getUserLongFormPosts,
  deleteLongFormPost,
  publishLongFormPost,
  getDraftLongFormPosts,
  getPublishedLongFormPosts,
  getScheduledLongFormPosts,
  getLongFormPostsByIds,
  getCronDueScheduledLongFormPosts,
  getPastLongFormPosts,
} from "~/features/posts/server";
import { prisma } from "~/lib/prisma.server";

describe("Longform Post Queries - Extended", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getUserLongFormPosts", () => {
    it("should get user longform posts with pagination", async () => {
      const mockPosts = [
        { id: "longform-1", userId: TEST_USER_ID },
        { id: "longform-2", userId: TEST_USER_ID },
      ];
      (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPosts);
      (prisma.longFormPost.count as ReturnType<typeof vi.fn>).mockResolvedValue(
        10
      );

      const result = await getUserLongFormPosts({
        userId: TEST_USER_ID,
        page: 1,
        limit: 10,
      });

      expect(prisma.longFormPost.findMany).toHaveBeenCalledWith({
        where: { userId: TEST_USER_ID },
        orderBy: { updatedAt: "desc" },
        skip: 0,
        take: 10,
      });
      expect(result.posts).toEqual(mockPosts);
      expect(result.total).toBe(10);
      expect(result.pages).toBe(1);
      expect(result.currentPage).toBe(1);
    });

    it("should filter by isPublished", async () => {
      (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue([]);
      (prisma.longFormPost.count as ReturnType<typeof vi.fn>).mockResolvedValue(
        0
      );

      await getUserLongFormPosts({
        userId: TEST_USER_ID,
        isPublished: true,
        page: 1,
        limit: 10,
      });

      expect(prisma.longFormPost.findMany).toHaveBeenCalledWith({
        where: { userId: TEST_USER_ID, currentState: "PUBLISHED" },
        orderBy: { updatedAt: "desc" },
        skip: 0,
        take: 10,
      });
    });

    it("should calculate pagination correctly", async () => {
      (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue([]);
      (prisma.longFormPost.count as ReturnType<typeof vi.fn>).mockResolvedValue(
        25
      );

      const result = await getUserLongFormPosts({
        userId: TEST_USER_ID,
        page: 2,
        limit: 10,
      });

      expect(result.pages).toBe(3);
      expect(result.currentPage).toBe(2);
    });
  });

  describe("deleteLongFormPost", () => {
    it("should delete a longform post", async () => {
      const mockPost = { id: TEST_LONGFORM_ID, userId: TEST_USER_ID };
      (
        prisma.longFormPost.findUnique as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPost);
      (
        prisma.longFormPost.delete as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPost);

      const result = await deleteLongFormPost({
        id: TEST_LONGFORM_ID,
        userId: TEST_USER_ID,
      });

      expect(prisma.longFormPost.delete).toHaveBeenCalledWith({
        where: { id: TEST_LONGFORM_ID, userId: TEST_USER_ID },
      });
      expect(result).toEqual(mockPost);
    });
  });

  describe("publishLongFormPost", () => {
    it("should publish a longform post", async () => {
      const mockPost = { id: TEST_LONGFORM_ID, currentState: "PUBLISHED" };
      const signedEvent = {
        id: "event-123",
        pubkey: "pk-123",
        created_at: 1234567890,
        kind: 30023,
        content: "test",
        tags: [],
        sig: "sig-123",
      };
      const nostrEvent = {
        id: "event-123",
        pubkey: "pk-123",
        created_at: 1234567890,
        kind: 30023,
        content: "test",
        tags: [],
      };

      // State machine reads current state first, then publishLongFormPost reads the updated row.
      (prisma.longFormPost.findUnique as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ currentState: "DRAFT" })
        .mockResolvedValueOnce(mockPost);

      (
        prisma.longFormPost.update as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPost);

      const result = await publishLongFormPost({
        id: TEST_LONGFORM_ID,
        userId: TEST_USER_ID,
        signedEvent,
        nostrEvent,
      });

      expect(prisma.longFormPost.update).toHaveBeenCalledWith({
        where: {
          id: TEST_LONGFORM_ID,
          userId: TEST_USER_ID,
          currentState: "DRAFT",
        },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- Jest expect matchers have complex types
        data: expect.objectContaining({
          currentState: "PUBLISHED",
          status: "ACTIVE",
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- Jest expect matchers have complex types
          publishedAt: expect.any(Date),
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- Jest expect matchers have complex types
          postedAt: expect.any(Date),
          signedEvent,
          nostrEvent,
          nostrEventId: "event-123",
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- Jest expect matchers have complex types
          publishAttemptId: expect.any(String),
        }),
      });
      expect(prisma.longFormPostStateTransition.create).toHaveBeenCalled();
      expect(result).toEqual(mockPost);
    });
  });

  describe("getDraftLongFormPosts", () => {
    it("should get draft longform posts", async () => {
      const mockPosts = [
        { id: "longform-1", userId: TEST_USER_ID, currentState: "DRAFT" },
      ];
      (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPosts);
      (prisma.longFormPost.count as ReturnType<typeof vi.fn>).mockResolvedValue(
        1
      );

      const result = await getDraftLongFormPosts({ userId: TEST_USER_ID });

      expect(prisma.longFormPost.findMany).toHaveBeenCalledWith({
        where: { userId: TEST_USER_ID, currentState: "DRAFT" },
        include: { queueType: true },
        orderBy: { updatedAt: "desc" },
        skip: 0,
        take: 20,
      });
      expect(result.posts).toEqual(mockPosts);
      expect(result.pagination).toMatchObject({
        currentPage: 1,
        limit: 20,
        total: 1,
        pages: 1,
      });
    });
  });

  describe("getPublishedLongFormPosts", () => {
    it("should get published longform posts with pagination", async () => {
      const mockPosts = [
        { id: "longform-1", userId: TEST_USER_ID, currentState: "PUBLISHED" },
      ];
      (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPosts);
      (prisma.longFormPost.count as ReturnType<typeof vi.fn>).mockResolvedValue(
        5
      );

      const result = await getPublishedLongFormPosts({
        userId: TEST_USER_ID,
        page: 1,
        limit: 10,
      });

      const callArgs = (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mock.calls[0]?.[0] as
        { where?: { userId?: string; currentState?: string } } | undefined;
      expect(callArgs?.where?.userId).toBe(TEST_USER_ID);
      expect(callArgs?.where?.currentState).toBe("PUBLISHED");
      expect(result.posts).toEqual(mockPosts);
      expect(result.pagination.total).toBe(5);
      expect(result.pagination.currentPage).toBe(1);
    });
  });

  describe("getScheduledLongFormPosts", () => {
    it("should get scheduled longform posts", async () => {
      const mockPosts = [
        { id: "longform-1", userId: TEST_USER_ID, currentState: "SCHEDULED" },
      ];
      (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPosts);
      (prisma.longFormPost.count as ReturnType<typeof vi.fn>).mockResolvedValue(
        5
      );

      const result = await getScheduledLongFormPosts({ userId: TEST_USER_ID });

      const callArgs = (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mock.calls[0]?.[0] as
        { where?: { userId?: string; currentState?: string } } | undefined;
      expect(callArgs?.where?.userId).toBe(TEST_USER_ID);
      expect(callArgs?.where?.currentState).toBe("SCHEDULED");
      expect(result.posts).toEqual(mockPosts);
      expect(result.pagination).toMatchObject({
        currentPage: 1,
        limit: 20,
        total: 5,
        pages: 1,
      });
    });
  });

  describe("getLongFormPostsByIds", () => {
    it("should get longform posts by IDs", async () => {
      const mockPosts = [
        { id: "longform-1", userId: TEST_USER_ID },
        { id: "longform-2", userId: TEST_USER_ID },
      ];
      (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPosts);

      const result = await getLongFormPostsByIds({
        ids: ["longform-1", "longform-2"],
        userId: TEST_USER_ID,
      });

      const callArgs = (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mock.calls[0]?.[0] as
        { where?: { id?: { in?: string[] }; userId?: string } } | undefined;
      expect(callArgs?.where?.id?.in).toEqual(["longform-1", "longform-2"]);
      expect(callArgs?.where?.userId).toBe(TEST_USER_ID);
      expect(result).toEqual(mockPosts);
    });
  });

  describe("getCronDueScheduledLongFormPosts", () => {
    it("should get longform posts due for posting", async () => {
      const now = Math.floor(Date.now() / 1000);
      const mockPosts = [
        {
          id: "longform-1",
          scheduledFor: String(now - 100),
          currentState: "SCHEDULED",
        },
      ];
      (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPosts);

      const result = await getCronDueScheduledLongFormPosts();

      const callArgs = (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mock.calls[0]?.[0] as
        | {
            where?: {
              currentState?: string;
              scheduledAtUtc?: { lte?: Date };
            };
          }
        | undefined;
      expect(callArgs?.where?.currentState).toBe("SCHEDULED");
      expect(callArgs?.where?.scheduledAtUtc).toBeDefined();
      expect(result).toEqual(mockPosts);
    });
  });

  // updateLongFormPostStatus was removed - state transitions now use LongFormPostStateMachine

  describe("getPastLongFormPosts", () => {
    it("should get past longform posts", async () => {
      const startDate = new Date("2024-01-01");
      const endDate = new Date("2024-12-31");
      const mockPosts = [
        { id: "longform-1", userId: TEST_USER_ID, currentState: "PUBLISHED" },
      ];
      (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue(mockPosts);

      const result = await getPastLongFormPosts({
        userId: TEST_USER_ID,
        startDate,
        endDate,
      });

      const callArgs = (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mock.calls[0]?.[0] as
        | { where?: { userId?: string; currentState?: string; OR?: unknown } }
        | undefined;
      expect(callArgs?.where?.userId).toBe(TEST_USER_ID);
      expect(callArgs?.where?.currentState).toBe("PUBLISHED");
      expect(callArgs?.where?.OR).toBeDefined(); // Query uses OR for date filtering
      expect(result).toEqual(mockPosts);
    });

    it("should filter by queue type when provided", async () => {
      const startDate = new Date("2024-01-01");
      const endDate = new Date("2024-12-31");
      (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mockResolvedValue([]);

      await getPastLongFormPosts({
        userId: TEST_USER_ID,
        startDate,
        endDate,
        queueType: "Queue 1",
      });

      const callArgs = (
        prisma.longFormPost.findMany as ReturnType<typeof vi.fn>
      ).mock.calls[0]?.[0] as
        { where?: { queueType?: { name?: string } } } | undefined;
      expect(callArgs?.where?.queueType).toEqual({ name: "Queue 1" });
    });
  });
});
