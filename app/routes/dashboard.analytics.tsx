import {
  Link,
  redirect,
  useActionData,
  useLoaderData,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
  type ShouldRevalidateFunctionArgs,
} from "react-router";

import { AnalyticsComparePage } from "~/features/analytics/AnalyticsComparePage";
import { AnalyticsConversationsPage } from "~/features/analytics/AnalyticsConversationsPage";
import { AnalyticsEngagementPage } from "~/features/analytics/AnalyticsEngagementPage";
import { AnalyticsMetricGuide } from "~/features/analytics/AnalyticsMetricGuide";
import { AnalyticsPatternsPage } from "~/features/analytics/AnalyticsPatternsPage";
import { AnalyticsPublishingPage } from "~/features/analytics/AnalyticsPublishingPage";
import { AnalyticsResurfacedPage } from "~/features/analytics/AnalyticsResurfacedPage";
import { AnalyticsSeriesPage } from "~/features/analytics/AnalyticsSeriesPage";
import { AnalyticsTrendsPage } from "~/features/analytics/AnalyticsTrendsPage";
import { loadNoteComparison } from "~/features/analytics/compare-notes.server";
import { readContentFilters } from "~/features/analytics/content-catalog";
import { createAnalyticsFollowUp } from "~/features/analytics/content-insights.server";
import { loadContentPatterns } from "~/features/analytics/content-patterns.server";
import { loadConversationActivity } from "~/features/analytics/conversations-activity.server";
import { loadEngagementCalendar } from "~/features/analytics/engagement-calendar.server";
import { loadPostAnalyticsPage } from "~/features/analytics/load-post-analytics.server";
import { loadMetricDictionary } from "~/features/analytics/metric-dictionary.server";
import { PostAnalyticsPage } from "~/features/analytics/PostAnalyticsPage";
import { loadPublishingAnalytics } from "~/features/analytics/publishing-analytics.server";
import { loadResurfacedConversations } from "~/features/analytics/resurfaced-conversations.server";
import { collectViewerPostAnalytics } from "~/features/analytics/run-sweep.server";
import { loadSeriesParticipation } from "~/features/analytics/series-participation.server";
import {
  recoverWeeklyHistory,
  type WeeklyRecovery,
} from "~/features/analytics/weekly-history.server";
import {
  getAnalyticsAccount,
  loadAnalyticsTrends,
  loadBasicAnalytics,
  loadWeeklyReview,
  updateWeeklyReview,
} from "~/features/analytics/weekly-review.server";
import { weeklyWindow } from "~/features/analytics/weekly-window.server";
import {
  BasicAnalyticsPage,
  WeeklyAnalyticsPage,
} from "~/features/analytics/WeeklyAnalyticsPage";
import { requireUserId } from "~/features/auth/auth.server";
import { withCSRFProtection } from "~/lib/csrf.server";

export async function loader({ request, url }: LoaderFunctionArgs) {
  const userId = await requireUserId(request);
  const account = await getAnalyticsAccount(userId);
  if (!account)
    throw new Response("Analytics account unavailable", { status: 404 });
  const additionalViews = {
    activity: null,
    comparison: null,
    resurfaced: null,
    series: null,
    engagement: null,
    metricGuide: null,
    trends: null,
    patterns: null,
    publishing: null,
    basic: null,
    weekly: null,
    posts: null,
  };
  const view = url.searchParams.get("view");
  if (view === "metric-definitions") {
    return {
      ...additionalViews,
      metricGuide: { dictionary: await loadMetricDictionary() },
    };
  }
  if (!account.paid) {
    return {
      ...additionalViews,
      basic: await loadBasicAnalytics(userId, account),
    };
  }
  const selected = url.searchParams.get("event")?.trim() ?? null;
  if (view === "trends") {
    return {
      ...additionalViews,
      trends: await loadAnalyticsTrends(userId, account, url.searchParams),
    };
  }
  if (view === "conversation-activity") {
    return {
      ...additionalViews,
      activity: await loadConversationActivity(
        account.pubkey,
        account.timezone,
        url.searchParams
      ),
    };
  }
  if (view === "engagement") {
    return {
      ...additionalViews,
      engagement: await loadEngagementCalendar(
        account.pubkey,
        account.timezone,
        url.searchParams
      ),
    };
  }
  if (view === "compare") {
    return {
      ...additionalViews,
      comparison: await loadNoteComparison(
        userId,
        account.pubkey,
        url.searchParams
      ),
    };
  }
  if (view === "resurfaced") {
    return {
      ...additionalViews,
      resurfaced: await loadResurfacedConversations(
        account.pubkey,
        account.timezone,
        url.searchParams
      ),
    };
  }
  if (view === "series") {
    return {
      ...additionalViews,
      series: await loadSeriesParticipation(
        account.pubkey,
        account.timezone,
        url.searchParams
      ),
    };
  }
  if (view === "patterns") {
    return {
      ...additionalViews,
      patterns: await loadContentPatterns(account.pubkey, url.searchParams),
    };
  }
  if (view === "publishing") {
    return {
      ...additionalViews,
      publishing: await loadPublishingAnalytics(
        userId,
        account.timezone,
        url.searchParams
      ),
    };
  }
  if (!selected && view !== "content" && view !== "recycle") {
    return {
      ...additionalViews,
      weekly: await loadWeeklyReview(userId, account, url.searchParams),
    };
  }
  const indexUnavailable = await collectViewerPostAnalytics(userId, selected);
  return {
    ...additionalViews,
    posts: await loadPostAnalyticsPage({
      userId,
      collectionActive: true,
      selectedEventId: selected,
      indexUnavailable,
      filters: readContentFilters(url.searchParams),
      timezone: account.timezone,
      pubkey: account.pubkey,
      ideasPubkey: view === "recycle" ? account.pubkey : undefined,
    }),
  };
}

export const action = withCSRFProtection(
  async ({ request }: ActionFunctionArgs) => {
    const userId = await requireUserId(request);
    const account = await getAnalyticsAccount(userId);
    if (!account?.paid)
      throw new Response("Paid Analytics required", { status: 403 });
    const form = await request.formData();
    if (form.get("intent") === "recover-history") {
      const now = new Date();
      return {
        recovery: await recoverWeeklyHistory(
          userId,
          account.pubkey,
          weeklyWindow(account.timezone, now),
          now
        ),
      };
    }
    if (
      form.get("intent") === "analytics-follow-up" ||
      form.get("intent") === "analytics-recycle"
    ) {
      const draft = await createAnalyticsFollowUp(userId, form);
      if (!draft) throw new Response("Content unavailable", { status: 404 });
      return redirect(
        `/dashboard/compose?type=post&mode=edit_draft&id=${encodeURIComponent(draft.draftId)}`
      );
    }
    const ok = await updateWeeklyReview(userId, account, form);
    return Response.json({ ok }, { status: ok ? 200 : 400 });
  }
);

export function shouldRevalidate({
  currentUrl,
  nextUrl,
  formData,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  if (
    !formData &&
    currentUrl.pathname === nextUrl.pathname &&
    currentUrl.searchParams.has("event") &&
    currentUrl.search !== nextUrl.search
  ) {
    const dataParams = (url: URL) => {
      const params = new URLSearchParams(url.search);
      for (const key of [
        "compareAge",
        "compareMetric",
        "compareFormat",
        "ageRange",
      ]) {
        params.delete(key);
      }
      params.sort();
      return params.toString();
    };
    if (dataParams(currentUrl) === dataParams(nextUrl)) return false;
  }
  const intent = formData?.get("intent");
  return intent === "exposure" ||
    intent === "evidence" ||
    intent === "useful" ||
    intent === "irrelevant"
    ? false
    : defaultShouldRevalidate;
}

export default function DashboardAnalyticsRoute() {
  const data = useLoaderData<typeof loader>();
  const actionData = useActionData<{ recovery?: WeeklyRecovery }>();
  if (data.metricGuide)
    return <AnalyticsMetricGuide dictionary={data.metricGuide.dictionary} />;
  if (data.trends)
    return (
      <AnalyticsTrendsPage data={data.trends} recovery={actionData?.recovery} />
    );
  if (data.activity) return <AnalyticsConversationsPage data={data.activity} />;
  if (data.comparison) return <AnalyticsComparePage data={data.comparison} />;
  if (data.resurfaced)
    return <AnalyticsResurfacedPage data={data.resurfaced} />;
  if (data.series) return <AnalyticsSeriesPage data={data.series} />;
  if (data.engagement)
    return <AnalyticsEngagementPage data={data.engagement} />;
  if (data.patterns) return <AnalyticsPatternsPage data={data.patterns} />;
  if (data.publishing)
    return <AnalyticsPublishingPage data={data.publishing} />;
  if (data.basic) return <BasicAnalyticsPage data={data.basic} />;
  if (data.weekly) return <WeeklyAnalyticsPage data={data.weekly} />;
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-4 pt-6">
        <Link
          className="text-link focus-ring text-sm"
          to="/dashboard/analytics"
          viewTransition
        >
          ← Weekly review
        </Link>
      </div>
      <PostAnalyticsPage data={data.posts} />
    </>
  );
}
