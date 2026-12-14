import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import {
  Form,
  Link,
  useLocation,
  useNavigationType,
  type LinkProps,
} from "react-router";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

export const analyticsPath = "/dashboard/analytics";

interface AnalyticsScope {
  period: string | null;
  range: { from: string; to: string } | null;
  review: string | null;
  lookback: number | null;
}

const AnalyticsScopeContext = createContext<
  (AnalyticsScope & { rememberFocus: (link: string) => void }) | null
>(null);
const weeklyViews = new Set(["", "audience", "conversations", "support"]);
const dateViews = new Set([
  "content",
  "content-performance",
  "recycle",
  "publishing",
  "engagement",
  "conversation-activity",
  "resurfaced",
  "relay-report",
]);
const sections = [
  ["", "Overview"],
  ["audience", "Audience"],
  ["conversations", "Conversations"],
  ["support", "Support"],
  ["content", "Content"],
  ["publishing", "Publishing"],
  ["history", "History"],
] as const;
const parentView: Readonly<Record<string, string | undefined>> = {
  "conversation-activity": "conversations",
  resurfaced: "conversations",
  series: "audience",
  trends: "audience",
  followers: "audience",
  "follower-activity": "audience",
  accounts: "audience",
  compare: "content",
  "content-performance": "content",
  shares: "content",
  cohort: "content",
  recycle: "content",
  patterns: "content",
  polls: "content",
  engagement: "content",
  "publishing-history": "publishing",
  experiments: "publishing",
  outcomes: "history",
  "relay-report": "publishing",
};

export function AnalyticsPeriodField() {
  const scope = useContext(AnalyticsScopeContext);
  return scope?.period ? (
    <input type="hidden" name="period" value={scope.period} />
  ) : null;
}

export function AnalyticsLink({
  to,
  restoreFocusOnBack,
  onClick,
  ...props
}: Omit<LinkProps, "to"> & { to: string; restoreFocusOnBack?: string }) {
  const scope = useContext(AnalyticsScopeContext);
  const url = new URL(to, "https://analytics.invalid");
  const clicked: LinkProps["onClick"] = (event) => {
    onClick?.(event);
    if (
      restoreFocusOnBack &&
      !event.defaultPrevented &&
      event.button === 0 &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !props.target &&
      !props.reloadDocument
    ) {
      scope?.rememberFocus(restoreFocusOnBack);
    }
  };
  if (scope && url.pathname === analyticsPath) {
    const view = url.searchParams.get("view") ?? "";
    const { searchParams } = url;
    if (scope.period && !searchParams.has("period")) {
      searchParams.set("period", scope.period);
    }
    if (
      scope.review &&
      weeklyViews.has(view) &&
      searchParams.get("period") === scope.period &&
      !searchParams.has("review")
    ) {
      searchParams.set("review", scope.review);
    }
    if (
      scope.lookback &&
      weeklyViews.has(view) &&
      !searchParams.has("lookback")
    ) {
      searchParams.set("lookback", String(scope.lookback));
    }
    if (
      scope.range &&
      dateViews.has(view) &&
      !searchParams.has("from") &&
      !searchParams.has("to")
    ) {
      searchParams.set("from", scope.range.from);
      searchParams.set("to", scope.range.to);
    }
    return (
      <Link
        to={`${url.pathname}${url.search}${url.hash}`}
        {...props}
        data-analytics-return={restoreFocusOnBack}
        onClick={clicked}
      />
    );
  }
  return <Link to={to} {...props} onClick={onClick} />;
}

export function AnalyticsNavigation({
  scope,
  view,
  profile,
  timezone,
  weeks,
  children,
}: {
  scope: AnalyticsScope;
  view: string;
  profile: string;
  timezone: string;
  weeks: Array<{ from: string; label: string }>;
  children: ReactNode;
}) {
  const section = parentView[view] ?? view;
  const { key } = useLocation();
  const navigationType = useNavigationType();
  const stored = useRef(new Map<string, { link: string; top: number }>());

  function rememberFocus(link: string) {
    const main = document.querySelector("main#page-content");
    const positions = stored.current;
    positions.delete(key);
    positions.set(key, { link, top: main?.scrollTop ?? 0 });
    const oldest = positions.keys().next().value;
    if (positions.size > 24 && oldest) positions.delete(oldest);
  }

  useEffect(() => {
    const position = stored.current.get(key);
    if (navigationType !== "POP" || !position) return;
    const frame = requestAnimationFrame(() => {
      const links = document.querySelectorAll<HTMLAnchorElement>(
        `[data-analytics-return="${CSS.escape(position.link)}"]`
      );
      const visible =
        [...links].find((link) => link.getClientRects().length) ??
        (links.length === 1 ? links[0] : undefined);
      if (!visible) return;
      const disclosure = visible.closest("details");
      if (disclosure) disclosure.open = true;
      if (!visible.getClientRects().length) return;
      const main = document.querySelector("main#page-content");
      if (main) main.scrollTop = position.top;
      visible.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [key, navigationType]);

  return (
    <AnalyticsScopeContext.Provider value={{ ...scope, rememberFocus }}>
      <div className="@container mx-auto w-full max-w-6xl px-4 pt-3">
        <nav
          aria-label="Analytics sections"
          className="border-border hidden flex-wrap gap-1 border-b @min-[42rem]:flex"
        >
          {sections.map(([key, title]) => (
            <AnalyticsLink
              key={key}
              to={key ? `${analyticsPath}?view=${key}` : analyticsPath}
              aria-current={section === key ? "page" : undefined}
              className={cn(
                "focus-ring inline-flex min-h-11 max-w-full shrink-0 items-center rounded-t-md border-b-2 px-3 text-sm font-medium wrap-anywhere",
                section === key
                  ? "border-brand-strong text-brand-text"
                  : "text-text-secondary hover:text-text border-transparent"
              )}
            >
              {title}
            </AnalyticsLink>
          ))}
        </nav>
        <details
          key={section}
          className="border-border bg-surface rounded-lg border @min-[42rem]:hidden"
        >
          <summary className="focus-ring min-h-11 cursor-pointer px-3 py-2 text-sm font-medium">
            Analytics ·{" "}
            {sections.find(([key]) => key === section)?.[1] ?? "Overview"}
          </summary>
          <nav
            aria-label="Analytics sections"
            className="border-border grid border-t px-3 py-1"
          >
            {sections.map(([key, title]) => (
              <AnalyticsLink
                key={key}
                to={key ? `${analyticsPath}?view=${key}` : analyticsPath}
                aria-current={section === key ? "page" : undefined}
                className={cn(
                  "focus-ring inline-flex min-h-11 items-center rounded px-2 text-sm",
                  section === key && "bg-brand/10 text-brand-text font-semibold"
                )}
              >
                {title}
              </AnalyticsLink>
            ))}
          </nav>
        </details>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className="text-text-secondary text-xs wrap-anywhere">
            {profile} · {timezone}
          </p>
          {weeklyViews.has(view) ? (
            <Form
              method="get"
              action={analyticsPath}
              className="flex max-w-full min-w-0 flex-wrap items-center gap-2"
            >
              {view ? <input type="hidden" name="view" value={view} /> : null}
              {scope.lookback ? (
                <input type="hidden" name="lookback" value={scope.lookback} />
              ) : null}
              <label className="sr-only" htmlFor="analytics-period">
                Review week
              </label>
              <select
                className="border-border bg-surface text-text focus-ring min-h-11 max-w-full min-w-0 flex-1 basis-[10rem] rounded-lg border px-2 text-sm dark:[color-scheme:dark]"
                id="analytics-period"
                name="period"
                key={scope.period}
                defaultValue={scope.period ?? ""}
              >
                {weeks[0]?.from === scope.period ? null : (
                  <option value="">Latest completed week</option>
                )}
                {weeks.map(({ from, label }) => (
                  <option key={from} value={from}>
                    {label}
                  </option>
                ))}
              </select>
              <Button
                type="submit"
                variant="outline"
                className="h-auto min-h-11 max-w-full wrap-anywhere whitespace-normal"
              >
                Apply week
              </Button>
            </Form>
          ) : null}
        </div>
      </div>
      {children}
    </AnalyticsScopeContext.Provider>
  );
}
