import {
  Link,
  useLoaderData,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
  type ShouldRevalidateFunctionArgs,
} from "react-router";

import { loadPostAnalyticsPage } from "~/features/analytics/load-post-analytics.server";
import { PostAnalyticsPage } from "~/features/analytics/PostAnalyticsPage";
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
  if (!account.paid) {
    return {
      basic: await loadBasicAnalytics(userId, account),
      weekly: null,
      posts: null,
    };
  }
  const selected = url.searchParams.get("event")?.trim() ?? null;
  if (!selected && url.searchParams.get("view") !== "content") {
    return {
      basic: null,
      weekly: await loadWeeklyReview(userId, account, url.searchParams),
      posts: null,
    };
  }
  const indexUnavailable = await collectViewerPostAnalytics(userId);
  return {
    basic: null,
    weekly: null,
    posts: await loadPostAnalyticsPage({
      userId,
      collectionActive: true,
      selectedEventId: selected,
      indexUnavailable,
    }),
  };
}

export const action = withCSRFProtection(
  async ({ request }: ActionFunctionArgs) => {
    const userId = await requireUserId(request);
    const account = await getAnalyticsAccount(userId);
    if (!account?.paid)
      throw new Response("Paid Analytics required", { status: 403 });
    const ok = await updateWeeklyReview(
      userId,
      account,
      await request.formData()
    );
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
