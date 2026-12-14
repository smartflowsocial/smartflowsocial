import { Download } from "lucide-react";
import { Form, useNavigation } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { AnalyticsLink, analyticsPath } from "./AnalyticsNavigation";
import type { loadAnalyticsHistory } from "./data/history.server";
import type { MilestoneMetric } from "./milestones";

type History = Awaited<ReturnType<typeof loadAnalyticsHistory>>;
const whole = new Intl.NumberFormat("en");
const sections = [
  ["weekly", "Weeks and publishing"],
  ["audience", "Followers"],
  ["content", "Content checkpoints"],
] as const;

function count(value: number | string | null) {
  return value == null
    ? "—"
    : whole.format(typeof value === "string" ? BigInt(value) : value);
}

function coverage(status: string | null) {
  if (status === "covered") return "Indexed coverage confirmed";
  if (status === "observed") return "Observed";
  if (status === "limited") return "Evidence limit reached";
  return "Unavailable";
}

function historyLink(category: History["category"], before?: string) {
  const params = new URLSearchParams({ view: "history", category });
  if (before) params.set("before", before);
  return `${analyticsPath}?${params}`;
}

export function AnalyticsHistoryPage({
  data,
  status,
}: {
  data: History;
  status?: string;
}) {
  const busy =
    useNavigation().formData?.get("intent") === "clear-analytics-history";
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6">
      <PageHeader title="Saved Analytics history" />
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="outline" className="min-h-11">
          <a href="/dashboard/analytics/export?scope=history">
            <Download aria-hidden /> Download history
          </a>
        </Button>
        <p className="text-muted text-sm">JSON Lines export</p>
      </div>
      {status ? (
        <p role="status" className="text-sm">
          {status}
        </p>
      ) : null}
      {data.paid ? (
        <>
          <nav
            aria-label="History measurements"
            className="flex flex-wrap gap-2"
          >
            {sections.map(([key, label]) => (
              <AnalyticsLink
                key={key}
                to={historyLink(key)}
                aria-current={data.category === key ? "page" : undefined}
                className={cn(
                  "focus-ring inline-flex min-h-11 items-center rounded-lg border px-3 text-sm",
                  data.category === key
                    ? "border-primary bg-primary/10 font-medium"
                    : "border-border bg-surface"
                )}
              >
                {label}
              </AnalyticsLink>
            ))}
          </nav>
          {data.category === "weekly" ? (
            <div className="flex flex-wrap gap-x-4">
              <AnalyticsLink
                to={`${analyticsPath}?view=trends`}
                className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
              >
                Explore account trends
              </AnalyticsLink>
              <AnalyticsLink
                to={`${analyticsPath}?view=engagement`}
                className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
              >
                Browse daily engagement
              </AnalyticsLink>
              <AnalyticsLink
                to={`${analyticsPath}?view=publishing-history`}
                restoreFocusOnBack="history-saved-queue-history"
                className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
              >
                Browse saved queue history
              </AnalyticsLink>
              <AnalyticsLink
                to={`${analyticsPath}?view=outcomes`}
                restoreFocusOnBack="history-outcomes"
                className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
              >
                Follow-up and reuse outcomes
              </AnalyticsLink>
            </div>
          ) : null}
          {data.category === "audience" ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <p className="text-muted text-sm">
                Saved observations by UTC day
              </p>
              <AnalyticsLink
                to={`${analyticsPath}?view=followers`}
                restoreFocusOnBack="history-follower-trends"
                className="text-link focus-ring inline-flex min-h-11 items-center text-sm font-medium"
              >
                Explore follower trends
              </AnalyticsLink>
            </div>
          ) : null}
          {data.items.length ? (
            <HistoryMeasurements data={data} />
          ) : (
            <p className="border-border bg-surface text-muted rounded-xl border p-4 text-sm">
              Saved measurements will appear here after collection.
            </p>
          )}
          {data.next ? (
            <AnalyticsLink
              to={historyLink(data.category, data.next)}
              className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
            >
              Older measurements
            </AnalyticsLink>
          ) : null}
        </>
      ) : (
        <p className="text-muted text-sm">
          Paid plans can browse saved history here. Your download and history
          controls are available on every plan.
        </p>
      )}
      <details className="border-border rounded-xl border p-4">
        <summary className="focus-ring flex min-h-11 cursor-pointer items-center text-sm font-medium">
          Clear saved history
        </summary>
        <Form
          method="post"
          action="/dashboard/analytics?view=history"
          className="mt-2 max-w-md space-y-3"
        >
          <p className="text-muted text-sm">
            This permanently removes saved Analytics measurements and evidence
            for this account. Future collection starts a new history. Your
            published posts stay on Nostr.
          </p>
          <label className="block text-sm">
            Type CLEAR to confirm
            <input
              name="confirm"
              required
              pattern="CLEAR"
              autoComplete="off"
              className="border-border focus-ring bg-surface mt-1 block min-h-11 w-full rounded-md border px-3"
            />
          </label>
          <Button
            type="submit"
            name="intent"
            value="clear-analytics-history"
            variant="destructive"
            className="min-h-11"
            disabled={busy}
          >
            {busy ? "Clearing history…" : "Permanently clear history"}
          </Button>
        </Form>
      </details>
    </div>
  );
}

function HistoryMeasurements({
  data,
}: {
  data: Extract<History, { paid: true }>;
}) {
  if (data.category === "audience") {
    return (
      <ul className="border-border bg-surface divide-border divide-y rounded-xl border">
        {data.items.map((row) => (
          <li
            key={row.day.toISOString()}
            className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm"
          >
            <time dateTime={row.day.toISOString()}>{row.label}</time>
            <span className="tabular-nums">{count(row.count)} followers</span>
          </li>
        ))}
      </ul>
    );
  }
  if (data.category === "content") {
    return (
      <ul className="grid gap-3 lg:grid-cols-2">
        {data.items.map((row) => {
          const totals = row.counts as Partial<Record<MilestoneMetric, number>>;
          const age =
            row.hours === 1
              ? "First hour"
              : row.hours === 24
                ? "First day"
                : "First week";
          const title = `${row.format === "article" ? "Article revision" : "Note"} from ${row.label}`;
          const linkClass =
            "text-link focus-ring inline-flex min-h-11 items-center text-sm font-medium";
          return (
            <li
              key={`${row.eventId}/${row.hours}`}
              className="border-border bg-surface min-w-0 space-y-2 rounded-xl border p-4"
            >
              {row.catalogued ? (
                <AnalyticsLink
                  to={`${analyticsPath}?view=content&event=${row.eventId}&compareAge=${row.hours}`}
                  className={linkClass}
                >
                  {title}
                </AnalyticsLink>
              ) : (
                <a
                  className={linkClass}
                  href={`https://nostrmash.com/notes/${row.eventId}`}
                >
                  {title}
                </a>
              )}
              {!row.catalogued ? (
                <AnalyticsLink
                  to={`${analyticsPath}?view=content&event=${row.eventId}`}
                  className={`${linkClass} ml-3`}
                >
                  Saved daily history
                </AnalyticsLink>
              ) : null}
              <p className="text-sm tabular-nums">
                {count(totals.reactions ?? null)} reactions ·{" "}
                {count(totals.replies ?? null)} replies ·{" "}
                {count(totals.reposts ?? null)} reposts ·{" "}
                {count(totals.zaps ?? null)} zaps · {count(totals.sats ?? null)}{" "}
                sats
              </p>
              <p className="text-muted text-xs">
                {age} · {coverage(row.covered ? "covered" : "observed")}
                {row.correctionLabel
                  ? ` · Corrected ${row.correctionLabel}`
                  : ""}
              </p>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <ul className="grid gap-3 lg:grid-cols-2">
      {data.items.map((row) => {
        const timeZone = row.timezone ?? "UTC";
        return (
          <li
            key={`${+row.startAt}/${+row.endAt}`}
            className="border-border bg-surface space-y-3 rounded-xl border p-4"
          >
            <div>
              <h2 className="font-medium">{row.label}</h2>
              <p className="text-muted text-xs">
                {timeZone}
                {row.correctionLabel
                  ? ` · Corrected ${row.correctionLabel}`
                  : ""}
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt>Direct replies</dt>
                <dd className="font-medium tabular-nums">
                  {count(row.replies)}
                </dd>
                <dd className="text-muted text-xs">
                  {coverage(row.replyStatus)}
                </dd>
              </div>
              <div>
                <dt>Sats</dt>
                <dd className="font-medium tabular-nums">{count(row.sats)}</dd>
                <dd className="text-muted text-xs">
                  {coverage(row.supportStatus)}
                  {row.receipts == null
                    ? ""
                    : ` · ${count(row.receipts)} receipts`}
                </dd>
              </div>
            </dl>
            {row.published == null ? null : (
              <p className="text-muted border-border border-t pt-2 text-sm tabular-nums">
                {count(row.published)} published · {count(row.scheduled)}{" "}
                scheduled · {count(row.failed)} failed
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
