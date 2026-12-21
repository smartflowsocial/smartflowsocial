// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useBulkDeletePostsMutation } from "~/features/posts/publishing/hooks/usePublishedPostsQuery";
import {
  clearUploadProviderCache,
  getUploadProvider,
} from "~/lib/query/hooks/useApiQuery";
import { QueryProvider, useQueryScope } from "~/lib/query/QueryProvider";

const cacheKey = ["published-posts", "list"];
const postA = { id: "post-a" };
const postB = { id: "post-b" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function renderPublishedMutation() {
  return renderHook(
    () => ({ mutation: useBulkDeletePostsMutation(), scope: useQueryScope() }),
    {
      wrapper: ({ children }) => (
        <MemoryRouter>
          <QueryProvider session="fixture-a">{children}</QueryProvider>
        </MemoryRouter>
      ),
    }
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("published delete acknowledgement", () => {
  it("sends one request when the connection drops after submission", async () => {
    const writes: string[] = [];
    const request = vi.fn(async () => {
      writes.push(postA.id);
      await Promise.resolve();
      throw new Error("fixture connection lost");
    });
    vi.stubGlobal("fetch", request);
    const { result } = renderPublishedMutation();
    const invalidate = vi.spyOn(
      result.current.scope.client,
      "invalidateQueries"
    );
    await act(async () => {
      await expect(
        result.current.mutation.mutateAsync({ postIds: [postA.id] })
      ).rejects.toMatchObject({ outcome: "unconfirmed" });
    });
    expect(writes).toEqual([postA.id]);
    expect(invalidate).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "/api/dashboard/published",
      expect.objectContaining({
        method: "POST",
        headers: { "X-SFS-Query-Session": "fixture-a" },
      })
    );
  });

  it("keeps a confirmed concurrent delete when an earlier operation is rejected", async () => {
    const earlier = deferred<Response>();
    const later = deferred<Response>();
    const request = vi
      .fn()
      .mockReturnValueOnce(earlier.promise)
      .mockReturnValueOnce(later.promise);
    vi.stubGlobal("fetch", request);
    const { result } = renderPublishedMutation();
    const { client } = result.current.scope;
    client.setQueryData(cacheKey, { posts: [postA, postB] });

    await act(async () => {
      const first = result.current.mutation.mutateAsync({
        postIds: [postA.id],
      });
      const rejected = expect(first).rejects.toMatchObject({
        outcome: "rejected",
      });
      const second = result.current.mutation.mutateAsync({
        postIds: [postB.id],
      });
      later.resolve(
        Response.json({
          success: true,
          results: [{ id: postB.id, type: "post", outcome: "deleted" }],
        })
      );
      await second;
      earlier.resolve(Response.json({ error: "Rejected" }, { status: 400 }));
      await rejected;
    });
    expect(
      (client.getQueryData(cacheKey) as { posts: unknown[] }).posts
    ).toEqual([postA]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("prunes only confirmed rows from a partial response and keeps concurrent cache writes", async () => {
    const reply = deferred<Response>();
    const started = deferred<void>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        started.resolve();
        return reply.promise;
      })
    );
    const { result } = renderPublishedMutation();
    const { client } = result.current.scope;
    const unrelated = { id: "unrelated" };
    client.setQueryData(cacheKey, { posts: [postA, postB] });
    await act(async () => {
      const pending = result.current.mutation.mutateAsync({
        postIds: [postA.id, postB.id],
      });
      await started.promise;
      client.setQueryData(cacheKey, {
        posts: [postA, postB, unrelated],
        longformPosts: [postA],
      });
      reply.resolve(
        Response.json({
          success: false,
          results: [
            { id: postA.id, type: "post", outcome: "deleted" },
            { id: postB.id, type: "post", outcome: "unconfirmed" },
          ],
        })
      );
      await pending;
    });
    expect(client.getQueryData(cacheKey)).toMatchObject({
      posts: [postB, unrelated],
      longformPosts: [postA],
    });
  });

  it.each([200, 500])(
    "treats a non-acknowledgement with HTTP %s as unconfirmed",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response("fixture", { status }))
      );
      const { result } = renderPublishedMutation();
      await act(async () => {
        await expect(
          result.current.mutation.mutateAsync({ postIds: [postA.id] })
        ).rejects.toMatchObject({ outcome: "unconfirmed" });
      });
    }
  );
});

describe("session query boundary", () => {
  it.each([null, "fixture-b", "new-session-for-fixture-a"])(
    "cancels old work and starts with an empty cache when entering %s",
    async (nextSession) => {
      let session: string | null = "fixture-a";
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryProvider session={session}>{children}</QueryProvider>
      );
      const { result, rerender } = renderHook(useQueryScope, { wrapper });
      const old = result.current;
      old.client.setQueryData(cacheKey, { posts: [postA] });
      const late = deferred<string>();
      const started = deferred<AbortSignal>();
      const read = old.client.fetchQuery({
        queryKey: ["pending"],
        queryFn: ({ signal }) => {
          started.resolve(signal);
          return late.promise;
        },
      });
      const cancelled = expect(read).rejects.toMatchObject({
        message: "CancelledError",
      });
      const signal = await started.promise;

      session = nextSession;
      rerender();
      await cancelled;
      late.resolve("old response");
      await late.promise;
      expect(signal.aborted).toBe(true);
      expect(old.signal.aborted).toBe(true);
      expect(result.current.client.getQueryData(cacheKey)).toBeUndefined();
      expect(result.current.client.getQueryData(["pending"])).toBeUndefined();
      expect(old.client.getQueryCache().getAll()).toEqual([]);
    }
  );

  it("does not apply an acknowledgement after logout has retired its mutation", async () => {
    const reply = deferred<Response>();
    const started = deferred<void>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        started.resolve();
        return reply.promise;
      })
    );
    const { result } = renderPublishedMutation();
    await act(async () => {
      const { scope, mutation } = result.current;
      scope.client.setQueryData(cacheKey, { posts: [postA] });
      const request = mutation.mutateAsync({ postIds: [postA.id] });
      const cancelled = expect(request).rejects.toMatchObject({
        name: "AbortError",
      });
      await started.promise;
      scope.dispose();
      reply.resolve(
        Response.json({
          success: true,
          results: [{ id: postA.id, type: "post", outcome: "deleted" }],
        })
      );
      await cancelled;
      expect(scope.client.getQueryCache().getAll()).toEqual([]);
    });
  });
});

describe("upload provider memoization", () => {
  it("keeps a late read from repopulating a cleared provider cache", async () => {
    const first = deferred<Response>();
    const request = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(Response.json({ provider: "fresh" }));
    vi.stubGlobal("fetch", request);
    clearUploadProviderCache();
    const previous = getUploadProvider();
    clearUploadProviderCache();
    await expect(getUploadProvider()).resolves.toEqual({ provider: "fresh" });
    first.resolve(Response.json({ provider: "previous" }));
    await previous;
    await expect(getUploadProvider()).resolves.toEqual({ provider: "fresh" });
    expect(request).toHaveBeenCalledTimes(2);
    clearUploadProviderCache();
  });
});
