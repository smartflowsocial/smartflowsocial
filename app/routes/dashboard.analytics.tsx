import {
  redirect,
  useActionData,
  useLoaderData,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
  type MetaFunction,
  type ShouldRevalidateFunctionArgs,
} from "react-router";

import {
  analyticsRange,
  withAnalyticsPeriod,
} from "~/features/analytics/analytics-range.server";
import { AnalyticsCohortPage } from "~/features/analytics/AnalyticsCohortPage";
import { AnalyticsComparePage } from "~/features/analytics/AnalyticsComparePage";
import { AnalyticsContentPerformancePage } from "~/features/analytics/AnalyticsContentPerformancePage";
import { AnalyticsConversationsPage } from "~/features/analytics/AnalyticsConversationsPage";
import { AnalyticsEngagementPage } from "~/features/analytics/AnalyticsEngagementPage";
import { AnalyticsFollowerActivityPage } from "~/features/analytics/AnalyticsFollowerActivityPage";
import { AnalyticsFollowerTrendsPage } from "~/features/analytics/AnalyticsFollowerTrendsPage";
import { AnalyticsFollowUpReportPage } from "~/features/analytics/AnalyticsFollowUpReportPage";
import { AnalyticsHistoryPage } from "~/features/analytics/AnalyticsHistoryPage";
import { AnalyticsMetricGuide } from "~/features/analytics/AnalyticsMetricGuide";
import {
  AnalyticsLink,
  AnalyticsNavigation,
} from "~/features/analytics/AnalyticsNavigation";
import { AnalyticsPatternsPage } from "~/features/analytics/AnalyticsPatternsPage";
import { AnalyticsPollsPage } from "~/features/analytics/AnalyticsPollsPage";
import { AnalyticsPublishingExperimentsPage } from "~/features/analytics/AnalyticsPublishingExperimentsPage";
import { AnalyticsPublishingHistoryPage } from "~/features/analytics/AnalyticsPublishingHistoryPage";
import { AnalyticsPublishingPage } from "~/features/analytics/AnalyticsPublishingPage";
import { AnalyticsRelayReportPage } from "~/features/analytics/AnalyticsRelayReportPage";
import { AnalyticsResurfacedPage } from "~/features/analytics/AnalyticsResurfacedPage";
import { AnalyticsSeriesPage } from "~/features/analytics/AnalyticsSeriesPage";
import { AnalyticsShareTimelinePage } from "~/features/analytics/AnalyticsShareTimelinePage";
import { AnalyticsTopAccountsPage } from "~/features/analytics/AnalyticsTopAccountsPage";
import { AnalyticsTrendsPage } from "~/features/analytics/AnalyticsTrendsPage";
import { loadNoteComparison } from "~/features/analytics/compare-notes.server";
import { readContentFilters } from "~/features/analytics/content-catalog";
import { loadContentCohort } from "~/features/analytics/content-cohort.server";
import { loadAnalyticsPolls } from "~/features/analytics/content-formats.server";
import { createAnalyticsFollowUp } from "~/features/analytics/content-insights.server";
import { loadContentPatterns } from "~/features/analytics/content-patterns.server";
import { loadConversationActivity } from "~/features/analytics/conversations-activity.server";
import { clearAnalyticsHistory } from "~/features/analytics/data/clear-history.server";
import { loadContentPerformancePatterns } from "~/features/analytics/data/content-performance-patterns.server";
import { loadFollowUpReport } from "~/features/analytics/data/follow-up-report.server";
import { loadFollowerActivityArchive } from "~/features/analytics/data/follower-activity-archive.server";
import { loadAnalyticsHistory } from "~/features/analytics/data/history.server";
import { recordOpportunityInteraction } from "~/features/analytics/data/opportunity-observation.server";
import { changeOpportunityPreference } from "~/features/analytics/data/opportunity-preferences.server";
import {
  cancelPublishingExperiment,
  loadPublishingExperiments,
  savePublishingExperiment,
} from "~/features/analytics/data/publishing-experiments.server";
import { loadEngagementCalendar } from "~/features/analytics/engagement-calendar.server";
import { loadFollowerTrends } from "~/features/analytics/follower-trends.server";
import { loadPostAnalyticsPage } from "~/features/analytics/load-post-analytics.server";
import { loadMetricDictionary } from "~/features/analytics/metric-dictionary.server";
import { PostAnalyticsPage } from "~/features/analytics/PostAnalyticsPage";
import { loadPublishingAnalytics } from "~/features/analytics/publishing-analytics.server";
import { loadPublishingHistory } from "~/features/analytics/publishing-history.server";
import { loadRelayReport } from "~/features/analytics/relay-report.server";
import { loadResurfacedConversations } from "~/features/analytics/resurfaced-conversations.server";
import { collectViewerPostAnalytics } from "~/features/analytics/run-sweep.server";
import { loadSeriesParticipation } from "~/features/analytics/series-participation.server";
import {
  loadQuoteParticipation,
  loadShareTimeline,
} from "~/features/analytics/share-timeline.server";
import { readShareWindow } from "~/features/analytics/share-window";
import {
  loadTopAccounts,
  topAccountsEnabled,
} from "~/features/analytics/top-accounts.server";
import {
  recoverWeeklyHistory,
  type WeeklyRecovery,
} from "~/features/analytics/weekly-history.server";
import {
  getAnalyticsAccount,
  loadAnalyticsTrends,
  loadBasicAnalytics,
  loadWeeklyReview,
  scheduleWeeklyAnalytics,
  updateWeeklyReview,
} from "~/features/analytics/weekly-review.server";
import {
  analyticsWeeks,
  weeklyWindow,
} from "~/features/analytics/weekly-window.server";
import {
  BasicAnalyticsPage,
  WeeklyAnalyticsPage,
} from "~/features/analytics/WeeklyAnalyticsPage";
import { requireUserId } from "~/features/auth/auth.server";
import { currentDeployment } from "~/features/payments/entitlements/deployment-mode.server";
import { withCSRFProtection } from "~/lib/csrf.server";
import { formatNpubShort } from "~/lib/nostr-conversion";
import { buildSeoMeta, siteOriginFromMatches } from "~/lib/seo";
import { NOINDEX } from "~/lib/seo-dashboard-routes";

export const meta: MetaFunction = ({ matches }) =>
  buildSeoMeta(
    { page: "Analytics", robots: NOINDEX },
    { siteOrigin: siteOriginFromMatches(matches) }
  );

export async function loader({ request, url }: LoaderFunctionArgs) {
  const userId = await requireUserId(request);
  const account = await getAnalyticsAccount(userId);
  if (!account)
    throw new Response("Analytics account unavailable", { status: 404 });
  const additionalViews = {
    activity: null,
    comparison: null,
    cohort: null,
    resurfaced: null,
    series: null,
    shares: null,
    engagement: null,
    followerTrends: null,
    followerActivity: null,
    topAccounts: null,
    topAccountsAvailable: false,
    metricGuide: null,
    trends: null,
    history: null,
    patterns: null,
    contentPerformance: null,
    polls: null,
    publishing: null,
    publishingHistory: null,
    experiments: null,
    outcomes: null,
    relayReport: null,
    basic: null,
    weekly: null,
    posts: null,
    navigation: null,
  };
  const view = url.searchParams.get("view");
  if (view === "metric-definitions" && !account.paid) {
    return {
      ...additionalViews,
      metricGuide: { dictionary: await loadMetricDictionary() },
    };
  }
  if (view === "history" && !account.paid) {
    return {
      ...additionalViews,
      history: await loadAnalyticsHistory(userId, account, url.searchParams),
    };
  }
  if (!account.paid) {
    return {
      ...additionalViews,
      basic: await loadBasicAnalytics(userId, account),
    };
  }
  const now = new Date();
  const selfHosted = currentDeployment().mode === "self-hosted";
  if (
    selfHosted &&
    (!account.requestedAt || +now - +account.requestedAt >= 86_400_000)
  ) {
    await scheduleWeeklyAnalytics(userId, account, now);
  }

  const weeks = analyticsWeeks(account.timezone, now);
  const search = url.searchParams;
  const range = analyticsRange(account.timezone, search, now);
  const explicitRange = search.has("from") && search.has("to") && !range.error;
  const period = explicitRange
    ? weeks.find((week) => week.from === range.from && week.to === range.to)
    : weeks.find((week) => week.from === search.get("period"));
  const paidViews = {
    ...additionalViews,
    navigation: {
      view: view ?? (search.has("event") ? "content" : ""),
      pubkey: account.pubkey,
      timezone: range.timezone,
      weeks: weeks.map(({ from, window }) => ({ from, label: window.label })),
      period: period?.from ?? null,
      range: explicitRange ? { from: range.from, to: range.to } : null,
    },
  };
  const selected = url.searchParams.get("event")?.trim() ?? null;
  if (view === "accounts") {
    const window = period?.window ?? weeklyWindow(account.timezone, now);
    return {
      ...paidViews,
      topAccounts: {
        window,
        rankings: await loadTopAccounts(account.pubkey, window),
        needsProviderConfiguration: selfHosted && !topAccountsEnabled(),
      },
    };
  }
  if (view === "shares") {
    const hours = readShareWindow(search.get("hours"));
    const comparison = search.get("compare");
    const quote = search.get("cohort");
    const follow = hours === 24 ? search.get("follow") : null;
    const window = period?.window ?? weeklyWindow(account.timezone, now);
    const [data, participation] = await Promise.all([
      loadShareTimeline(
        account.pubkey,
        selected,
        window.start,
        window.end,
        hours,
        comparison,
        follow
      ),
      loadQuoteParticipation(account.pubkey, selected, quote),
    ]);
    return {
      ...paidViews,
      shares: {
        data,
        participation,
        quote,
        follow,
        hours,
        comparison,
        eventId: selected,
        timezone: window.timezone,
        label: window.label,
      },
    };
  }
  if (view === "metric-definitions") {
    return {
      ...paidViews,
      metricGuide: { dictionary: await loadMetricDictionary() },
    };
  }
  if (view === "history") {
    return {
      ...paidViews,
      history: await loadAnalyticsHistory(userId, account, search),
    };
  }
  if (view === "trends") {
    return {
      ...paidViews,
      trends: await loadAnalyticsTrends(userId, account, search, now),
    };
  }
  if (view === "followers") {
    const [followerTrends] = await Promise.all([
      loadFollowerTrends(userId, account.timezone, search, now, account.pubkey),
      scheduleWeeklyAnalytics(userId, account, now),
    ]);
    return { ...paidViews, followerTrends };
  }
  if (view === "follower-activity") {
    return {
      ...paidViews,
      followerActivity: await loadFollowerActivityArchive(
        userId,
        account.pubkey,
        range.timezone,
        search.get("snapshot"),
        now
      ),
    };
  }
  if (view === "conversation-activity") {
    return {
      ...paidViews,
      activity: await loadConversationActivity(
        account.pubkey,
        account.timezone,
        url.searchParams
      ),
    };
  }
  if (view === "engagement") {
    const [engagement] = await Promise.all([
      loadEngagementCalendar(
        userId,
        account.pubkey,
        account.timezone,
        search,
        now
      ),
      scheduleWeeklyAnalytics(userId, account, now),
    ]);
    return {
      ...paidViews,
      engagement,
    };
  }
  if (view === "compare") {
    return {
      ...paidViews,
      comparison: await loadNoteComparison(
        userId,
        account.pubkey,
        url.searchParams
      ),
    };
  }
  if (view === "cohort") {
    return {
      ...paidViews,
      cohort: await loadContentCohort(userId, account.pubkey, search),
    };
  }
  if (view === "resurfaced") {
    return {
      ...paidViews,
      resurfaced: await loadResurfacedConversations(
        account.pubkey,
        account.timezone,
        url.searchParams,
        now
      ),
    };
  }
  if (view === "series") {
    return {
      ...paidViews,
      series: await loadSeriesParticipation(
        account.pubkey,
        account.timezone,
        url.searchParams,
        now
      ),
    };
  }
  if (view === "content-performance") {
    return {
      ...paidViews,
      contentPerformance: await loadContentPerformancePatterns(
        userId,
        account.pubkey,
        account.timezone,
        search,
        now
      ),
    };
  }
  if (view === "patterns") {
    return {
      ...paidViews,
      patterns: await loadContentPatterns(account.pubkey, url.searchParams),
    };
  }
  if (view === "polls") {
    return {
      ...paidViews,
      polls: await loadAnalyticsPolls(account.pubkey, search),
    };
  }
  switch (view) {
    case "publishing":
      return {
        ...paidViews,
        publishing: await loadPublishingAnalytics(
          userId,
          account.timezone,
          search,
          now,
          account.pubkey
        ),
      };
    case "publishing-history":
      return {
        ...paidViews,
        publishingHistory: await loadPublishingHistory(
          userId,
          account,
          search,
          now
        ),
      };
    case "experiments":
      return {
        ...paidViews,
        experiments: await loadPublishingExperiments(
          userId,
          account.pubkey,
          range.timezone,
          search,
          now
        ),
      };
    case "outcomes":
      return {
        ...paidViews,
        outcomes: await loadFollowUpReport(
          userId,
          account.pubkey,
          range.timezone,
          search,
          now
        ),
      };
    case "relay-report":
      return {
        ...paidViews,
        relayReport: await loadRelayReport(userId, account, search, now),
      };
  }
  if (!selected && view !== "content" && view !== "recycle") {
    return {
      ...paidViews,
      weekly: await loadWeeklyReview(userId, account, search, now),
      topAccountsAvailable: topAccountsEnabled(),
    };
  }
  const indexUnavailable = await collectViewerPostAnalytics(userId, selected);
  return {
    ...paidViews,
    posts: await loadPostAnalyticsPage({
      userId,
      collectionActive: true,
      selectedEventId: selected,
      indexUnavailable,
      filters: readContentFilters(
        withAnalyticsPeriod(account.timezone, search, now)
      ),
      timezone: account.timezone,
      pubkey: account.pubkey,
      ideasPubkey: view === "recycle" ? account.pubkey : undefined,
    }),
  };
}

export const action = withCSRFProtection(
  async ({ request }: ActionFunctionArgs) => {
    const userId = await requireUserId(request);
    if (new URL(request.url).searchParams.get("view") === "history") {
      const form = await request.formData();
      if (
        form.get("intent") !== "clear-analytics-history" ||
        form.get("confirm") !== "CLEAR"
      ) {
        return Response.json(
          { historyStatus: "Type CLEAR to confirm." },
          { status: 400 }
        );
      }
      const cleared = await clearAnalyticsHistory(userId);
      return Response.json(
        {
          historyStatus: cleared
            ? "Saved Analytics history cleared."
            : "This account is unavailable.",
        },
        { status: cleared ? 200 : 409 }
      );
    }
    const account = await getAnalyticsAccount(userId);
    if (!account?.paid)
      throw new Response("Paid Analytics required", { status: 403 });
    const form = await request.formData();
    const intent = form.get("intent");
    if (intent === "opportunity-viewed" || intent === "opportunity-opened") {
      const recorded = await recordOpportunityInteraction(
        userId,
        account.pubkey,
        form,
        new Date()
      );
      return new Response(null, { status: recorded ? 204 : 400 });
    }
    if (intent === "save-experiment" || intent === "cancel-experiment") {
      const base = "/dashboard/analytics?view=experiments";
      const now = new Date();
      if (intent === "cancel-experiment") {
        const id = form.get("id");
        return typeof id === "string" &&
          (await cancelPublishingExperiment(userId, account.pubkey, id, now))
          ? redirect(`${base}&experiment=${encodeURIComponent(id)}`)
          : Response.json(
              { experimentStatus: "This experiment cannot be cancelled." },
              { status: 409 }
            );
      }
      const timezone = weeklyWindow(account.timezone, now).timezone;
      const result = await savePublishingExperiment(
        userId,
        account.pubkey,
        timezone,
        form,
        now
      );
      return "id" in result
        ? redirect(`${base}&experiment=${encodeURIComponent(result.id)}`)
        : Response.json({ experimentStatus: result.error }, { status: 409 });
    }
    if (
      intent === "snooze-opportunity" ||
      intent === "dismiss-opportunity" ||
      intent === "restore-opportunity"
    ) {
      const changed = await changeOpportunityPreference(
        userId,
        account.pubkey,
        form,
        new Date()
      );
      return Response.json(
        { opportunity: changed },
        { status: changed ? 200 : 409 }
      );
    }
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
      const draft = await createAnalyticsFollowUp(userId, account.pubkey, form);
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
    currentUrl.search !== nextUrl.search &&
    currentUrl.searchParams.get("view") === "accounts" &&
    nextUrl.searchParams.get("view") === "accounts"
  ) {
    const currentScope = new URLSearchParams(currentUrl.search);
    const nextScope = new URLSearchParams(nextUrl.search);
    currentScope.delete("accountSort");
    nextScope.delete("accountSort");
    currentScope.sort();
    nextScope.sort();
    if (currentScope.toString() === nextScope.toString()) return false;
  }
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
    intent === "irrelevant" ||
    intent === "finding-preference"
    ? false
    : defaultShouldRevalidate;
}

export default function DashboardAnalyticsRoute() {
  const data = useLoaderData<typeof loader>();
  const actionData = useActionData<{
    experimentStatus?: string;
    recovery?: WeeklyRecovery;
    historyStatus?: string;
  }>();
  const content = data.history ? (
    <AnalyticsHistoryPage
      data={data.history}
      status={actionData?.historyStatus}
    />
  ) : data.experiments ? (
    <AnalyticsPublishingExperimentsPage
      data={data.experiments}
      status={actionData?.experimentStatus}
    />
  ) : (
    <AnalyticsView data={data} recovery={actionData?.recovery} />
  );
  if (!data.navigation) return content;
  const { navigation, weekly } = data;
  return (
    <AnalyticsNavigation
      key={navigation.pubkey}
      scope={{
        period: weekly?.dates.from ?? navigation.period,
        range: weekly?.dates ?? navigation.range,
        review: weekly?.snapshot ?? null,
        lookback: weekly?.lookback ?? null,
      }}
      view={weekly?.detail ?? (weekly ? "" : navigation.view)}
      profile={formatNpubShort(navigation.pubkey)}
      timezone={weekly?.window.timezone ?? navigation.timezone}
      weeks={navigation.weeks}
    >
      {content}
    </AnalyticsNavigation>
  );
}

function AnalyticsView({
  data,
  recovery,
}: {
  data: ReturnType<typeof useLoaderData<typeof loader>>;
  recovery?: WeeklyRecovery;
}) {
  if (data.metricGuide)
    return <AnalyticsMetricGuide dictionary={data.metricGuide.dictionary} />;
  if (data.trends)
    return <AnalyticsTrendsPage data={data.trends} recovery={recovery} />;
  if (data.followerTrends)
    return <AnalyticsFollowerTrendsPage data={data.followerTrends} />;
  if (data.topAccounts)
    return <AnalyticsTopAccountsPage {...data.topAccounts} />;
  if (data.outcomes)
    return <AnalyticsFollowUpReportPage data={data.outcomes} />;
  if (data.followerActivity)
    return <AnalyticsFollowerActivityPage {...data.followerActivity} />;
  if (data.activity) return <AnalyticsConversationsPage data={data.activity} />;
  if (data.comparison) return <AnalyticsComparePage data={data.comparison} />;
  if (data.cohort) return <AnalyticsCohortPage data={data.cohort} />;
  if (data.resurfaced)
    return <AnalyticsResurfacedPage data={data.resurfaced} />;
  if (data.series) return <AnalyticsSeriesPage data={data.series} />;
  if (data.shares) return <AnalyticsShareTimelinePage {...data.shares} />;
  if (data.engagement)
    return <AnalyticsEngagementPage data={data.engagement} />;
  if (data.contentPerformance)
    return <AnalyticsContentPerformancePage data={data.contentPerformance} />;
  if (data.patterns) return <AnalyticsPatternsPage data={data.patterns} />;
  if (data.polls)
    return (
      <AnalyticsPollsPage
        data={data.polls}
        timezone={data.navigation.timezone}
      />
    );
  if (data.publishingHistory)
    return <AnalyticsPublishingHistoryPage data={data.publishingHistory} />;
  if (data.relayReport)
    return <AnalyticsRelayReportPage data={data.relayReport} />;
  if (data.publishing)
    return <AnalyticsPublishingPage data={data.publishing} />;
  if (data.basic) return <BasicAnalyticsPage data={data.basic} />;
  if (data.weekly)
    return (
      <WeeklyAnalyticsPage
        data={data.weekly}
        topAccountsAvailable={data.topAccountsAvailable}
      />
    );
  if (!data.posts) return null;
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-4 pt-6">
        <AnalyticsLink
          className="text-link focus-ring text-sm"
          to="/dashboard/analytics"
          viewTransition
        >
          ← Weekly review
        </AnalyticsLink>
        {data.posts.history ? (
          <AnalyticsLink
            className="text-link focus-ring ml-4 inline-flex min-h-11 items-center text-sm"
            to={`/dashboard/analytics?view=shares&event=${data.posts.history.nostrEventId}`}
            restoreFocusOnBack="content-share-timeline"
          >
            Repost and quote timeline
          </AnalyticsLink>
        ) : null}
      </div>
      <PostAnalyticsPage data={data.posts} />
    </>
  );
}
