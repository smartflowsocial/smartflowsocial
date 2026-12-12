import type { LoaderFunctionArgs } from "react-router";

import { analyticsCsv } from "~/features/analytics/analytics-csv";
import {
  contentDateRange,
  withAnalyticsPeriod,
} from "~/features/analytics/analytics-range.server";
import { readContentFilters } from "~/features/analytics/content-catalog";
import { listContentPage } from "~/features/analytics/data/content-catalog.server";
import { downloadAnalyticsHistory } from "~/features/analytics/data/history-export.server";
import { listPerformanceLatest } from "~/features/analytics/data/post-analytics-store.server";
import { getAnalyticsAccount } from "~/features/analytics/weekly-review.server";
import { requireUserId } from "~/features/auth/auth.server";
import { satsFromMsats } from "~/features/nostrmash/parse";

export async function loader({ request, url }: LoaderFunctionArgs) {
  const userId = await requireUserId(request);
  if (url.searchParams.get("scope") === "history")
    return downloadAnalyticsHistory(userId);
  const account = await getAnalyticsAccount(userId);
  if (!account?.paid) {
    throw new Response("Paid Analytics required", { status: 403 });
  }
  const search = withAnalyticsPeriod(account.timezone, url.searchParams);
  const filters = { ...readContentFilters(search), page: 1 };
  const range = contentDateRange(account.timezone, filters);
  if (range?.error) throw new Response(range.error, { status: 422 });
  const notes = await listContentPage(userId, filters, 3001, range);
  if (notes.length > 3000)
    throw new Response("Narrow your filters to export up to 3,000 posts.", {
      status: 422,
    });
  const latest = new Map(
    (
      await listPerformanceLatest(
        userId,
        notes.map((note) => note.nostrEventId)
      )
    ).map((row) => [row.nostrEventId, row])
  );
  const rows = notes.map((note) => {
    const saved = latest.get(note.nostrEventId);
    const counts = saved?.missingFromIndex ? null : saved;
    return [
      note.nostrEventId,
      note.kind,
      note.eventCreatedAt?.toISOString() ?? null,
      note.contentExcerpt,
      counts?.reactionCount ?? null,
      counts?.replyCount ?? null,
      counts?.repostCount ?? null,
      counts?.zapCount ?? null,
      counts?.zapMsats == null ? null : satsFromMsats(counts.zapMsats),
      saved?.checkedAt.toISOString() ?? null,
      saved?.countSource ?? null,
      saved?.missingFromIndex ? "Index miss" : saved ? "Measured" : "Pending",
    ];
  });
  return new Response(
    analyticsCsv([
      [
        "Event",
        "Kind",
        "Published (UTC)",
        "Preview",
        "Reactions",
        "Replies",
        "Reposts",
        "Zaps",
        "Sats",
        "Checked (UTC)",
        "Source",
        "Status",
      ],
      ...rows,
    ]),
    {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="analytics-content.csv"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    }
  );
}
