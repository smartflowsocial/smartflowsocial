import {
  Link,
  redirect,
  useLoaderData,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
  type ShouldRevalidateFunctionArgs,
} from "react-router";

import { AnalyticsConversationsPage } from "~/features/analytics/AnalyticsConversationsPage";
import { AnalyticsPatternsPage } from "~/features/analytics/AnalyticsPatternsPage";
import { AnalyticsPublishingPage } from "~/features/analytics/AnalyticsPublishingPage";
import { readContentFilters } from "~/features/analytics/content-catalog";
import { createAnalyticsFollowUp } from "~/features/analytics/content-insights.server";
import { loadContentPatterns } from "~/features/analytics/content-patterns.server";
import { loadConversationActivity } from "~/features/analytics/conversations-activity.server";
import { loadPostAnalyticsPage } from "~/features/analytics/load-post-analytics.server";
import { PostAnalyticsPage } from "~/features/analytics/PostAnalyticsPage";
import { loadPublishingAnalytics } from "~/features/analytics/publishing-analytics.server";
import { collectViewerPostAnalytics } from "~/features/analytics/run-sweep.server";
import {
  getAnalyticsAccount,
  loadBasicAnalytics,
  loadWeeklyReview,
  updateWeeklyReview,
} from "~/features/analytics/weekly-review.server";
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
  const noActivity = { activity: null };
  if (!account.paid) {
    return {
      ...noActivity,
      patterns: null,
      publishing: null,
      basic: await loadBasicAnalytics(userId, account),
      weekly: null,
      posts: null,
    };
  }
  const selected = url.searchParams.get("event")?.trim() ?? null;
  const view = url.searchParams.get("view");
  if (view === "conversation-activity") {
    return {
      activity: await loadConversationActivity(
        account.pubkey,
        account.timezone,
        url.searchParams
      ),
      patterns: null,
      publishing: null,
      basic: null,
      weekly: null,
      posts: null,
    };
  }
  if (view === "patterns") {
    return {
      ...noActivity,
      basic: null,
      weekly: null,
      posts: null,
      publishing: null,
      patterns: await loadContentPatterns(account.pubkey, url.searchParams),
    };
  }
  if (view === "publishing") {
    return {
      ...noActivity,
      basic: null,
      weekly: null,
      posts: null,
      publishing: await loadPublishingAnalytics(
        userId,
        account.timezone,
        url.searchParams
      ),
    };
  }
  if (!selected && view !== "content" && view !== "recycle") {
    return {
      ...noActivity,
      patterns: null,
      publishing: null,
      basic: null,
      weekly: await loadWeeklyReview(userId, account, url.searchParams),
      posts: null,
    };
  }
  const indexUnavailable = await collectViewerPostAnalytics(userId);
  return {
    ...noActivity,
    patterns: null,
    publishing: null,
    basic: null,
    weekly: null,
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
  formData,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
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
  if (data.activity) return <AnalyticsConversationsPage data={data.activity} />;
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
