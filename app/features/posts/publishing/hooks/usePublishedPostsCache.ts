import type { QueryClient } from "@tanstack/react-query";

import {
  publishedDeleteKey,
  type PublishedDeleteItem,
} from "~/features/posts/published-delete-result";

const publishedPostsRoot = ["published-posts"] as const;

function isPublishedPostsCacheObject(
  value: unknown
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function filterRows(
  rows: unknown,
  deleted: Set<string>,
  fallbackType?: PublishedDeleteItem["type"]
): unknown {
  if (!Array.isArray(rows)) return rows;

  return rows.filter((row: unknown) => {
    if (!isPublishedPostsCacheObject(row)) return true;
    const id = row["id"];
    const type = fallbackType ?? row["type"];
    return (
      typeof id !== "string" ||
      (type !== "post" && type !== "longform") ||
      !deleted.has(publishedDeleteKey({ id, type }))
    );
  });
}

/** Prune only acknowledged items in the matching content type. */
export function prunePublishedPostsFromAllQueries(
  queryClient: QueryClient,
  items: readonly PublishedDeleteItem[]
): void {
  if (items.length === 0) return;
  const deleted = new Set(items.map((item) => publishedDeleteKey(item)));
  const prunePage = (page: unknown) => {
    if (!isPublishedPostsCacheObject(page)) return page;
    return {
      ...page,
      posts: filterRows(page["posts"], deleted, "post"),
      longformPosts: filterRows(page["longformPosts"], deleted, "longform"),
      allContent: filterRows(page["allContent"], deleted),
    };
  };

  queryClient.setQueriesData({ queryKey: publishedPostsRoot }, (old) => {
    if (!isPublishedPostsCacheObject(old)) return old;
    if (Array.isArray(old["pages"])) {
      return { ...old, pages: old["pages"].map((page) => prunePage(page)) };
    }
    return prunePage(old);
  });
}
