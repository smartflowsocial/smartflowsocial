const contentPath = "/dashboard/analytics";
export const CONTENT_PAGE_SIZE = 30;

export function readContentFilters(params: URLSearchParams) {
  const format = params.get("format");
  const sort = params.get("sort");
  const requestedPage = Number(params.get("page") ?? 1);
  return {
    query: params.get("q")?.trim().slice(0, 100) ?? "",
    from: params.get("from")?.slice(0, 10) ?? "",
    to: params.get("to")?.slice(0, 10) ?? "",
    format: format === "note" || format === "article" ? format : "",
    queue: params.get("queue")?.slice(0, 64) ?? "",
    sort:
      sort === "replies" ||
      sort === "reactions" ||
      sort === "reposts" ||
      sort === "sats" ||
      sort === "oldest"
        ? sort
        : "newest",
    page:
      Number.isSafeInteger(requestedPage) && requestedPage > 0
        ? Math.min(requestedPage, 1000)
        : 1,
  } as const;
}

export type ContentFilters = ReturnType<typeof readContentFilters>;

export function contentUrl(
  filters: ContentFilters,
  extras: { event?: string; page?: number; export?: boolean } = {}
) {
  const params = new URLSearchParams({ view: "content" });
  if (filters.query) params.set("q", filters.query);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.format) params.set("format", filters.format);
  if (filters.queue) params.set("queue", filters.queue);
  if (filters.sort !== "newest") params.set("sort", filters.sort);
  const page = extras.page ?? filters.page;
  if (page > 1) params.set("page", String(page));
  if (extras.event) params.set("event", extras.event);
  if (extras.export) return `${contentPath}/export?${params}`;
  return `${contentPath}?${params}`;
}
