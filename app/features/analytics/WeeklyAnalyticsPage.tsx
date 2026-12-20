import {
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  MessageCircle,
  UsersRound,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Form, Link, useFetcher } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { formatNpubShort } from "~/lib/nostr-conversion";
import { cn } from "~/lib/utils";

import { AnalyticsLink } from "./AnalyticsNavigation";
import { AnalyticsPerformanceOverview } from "./AnalyticsPerformanceOverview";
import { buildContentPreview } from "./content-preview";
import { ContentOpportunities } from "./ContentOpportunities";
import { QueuePerformance } from "./QueuePerformance";
import { participationLookbacks } from "./weekly-participation";
import type { Activity, Family, Reply } from "./weekly-review";
import type {
  BasicAnalyticsView,
  WeeklyReviewView,
} from "./weekly-review.server";
import { WeeklyCoverageDetails } from "./WeeklyCoverageDetails";
import {
  weeklySupportUrl,
  WeeklySupportWorks,
  WorkReceiptHeader,
} from "./WeeklySupportWorks";

const ANALYTICS_PATH = "/dashboard/analytics";
const formatter = new Intl.NumberFormat();
const zapSeriesLabel = "Sats in zap receipts by day";
const replyNoun = "direct reply";
const repliesNoun = "direct replies";
const familyOptions = [
  ["conversations", "Conversations"],
  ["support", "Support"],
] as const;
const focusOptions = [
  ["highlights", "Weekly highlights"],
  ...familyOptions,
  ["distribution", "Grow distribution"],
] as const;

function measure(value: number, singular: string, plural = `${singular}s`) {
  return `${formatter.format(value)} ${value === 1 ? singular : plural}`;
}

function sectionUrl(
  data: WeeklyReviewView,
  family: Family | "audience",
  page = 1,
  thread?: string
) {
  const params = new URLSearchParams({
    view: family,
    period: data.dates.from,
    lookback: String(data.lookback),
  });
  if (data.snapshot) params.set("review", data.snapshot);
  if (thread) params.set("thread", thread);
  if (page > 1) params.set("page", String(page));
  return `${ANALYTICS_PATH}?${params}`;
}

function coverageText(family: WeeklyReviewView["support"]) {
  return family === "limited"
    ? "This week exceeds the indexed evidence limit."
    : "Coverage check pending.";
}

function formatTime(data: Pick<WeeklyReviewView, "window">, value: Date) {
  return new Intl.DateTimeFormat("en", {
    timeZone: data.window.timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(value);
}

function ReviewSource({
  data,
}: {
  data: Pick<WeeklyReviewView, "window" | "checkedAt"> & { stale?: boolean };
}) {
  if (!data.checkedAt) return null;
  return (
    <p className="text-text-secondary text-xs">
      Indexed public activity · NostrMash · Checked{" "}
      {formatTime(data, new Date(data.checkedAt))}
      {data.stale ? " · Saved data" : ""}
    </p>
  );
}

function ReviewChart({
  buckets,
  days,
  unit,
  title,
  observed = false,
}: {
  buckets: number[];
  days: WeeklyReviewView["window"]["days"];
  unit: string;
  title: string;
  observed?: boolean;
}) {
  const maximum = Math.max(...buckets, 1);
  return (
    <figure className="bg-surface-raised border-border @container min-w-0 rounded-xl border p-3 wrap-anywhere sm:p-5">
      <figcaption className="text-sm font-medium">{title}</figcaption>
      <dl className="mt-3 grid gap-2 @min-[14rem]:grid-cols-7 @min-[14rem]:gap-1">
        {days.map((day, index) => {
          const value = buckets[index] ?? 0;
          const unknown = observed && value === 0;
          return (
            <div
              className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 @min-[14rem]:flex-col @min-[14rem]:items-center"
              key={day.startsAt}
            >
              <dt className="text-text-secondary text-xs @min-[14rem]:order-3">
                {day.label}
              </dt>
              <dd className="text-xs tabular-nums @min-[14rem]:order-1">
                <span aria-hidden="true">
                  {unknown
                    ? "—"
                    : value >= 1000
                      ? new Intl.NumberFormat("en", {
                          notation: "compact",
                        }).format(value)
                      : formatter.format(value)}
                </span>
                <span className="sr-only">
                  {unknown
                    ? "No recorded activity"
                    : `${formatter.format(value)} ${unit}`}
                </span>
              </dd>
              <dd
                className="order-2 hidden h-16 w-full items-end px-1 pb-1 sm:h-24 sm:px-2 @min-[14rem]:flex"
                aria-hidden="true"
              >
                <div
                  className="bg-chart-2 w-full rounded-t-sm"
                  style={{ height: `${(value / maximum) * 100}%` }}
                />
              </dd>
            </div>
          );
        })}
      </dl>
      {observed ? (
        <p className="text-text-secondary mt-2 text-xs">
          Observed activity. Index coverage is unconfirmed.
        </p>
      ) : null}
      <details className="text-text-secondary mt-2 text-xs">
        <summary className="focus-ring w-fit py-2">Exact daily values</summary>
        <p>
          {days
            .map(
              (day, index) =>
                `${day.label} ${observed && !buckets[index] ? "no recorded activity" : `${formatter.format(buckets[index] ?? 0)} ${unit}`}`
            )
            .join(" · ")}
        </p>
      </details>
    </figure>
  );
}

function ReviewExposure({ data }: { data: WeeklyReviewView }) {
  const { submit } = useFetcher();
  const last = useRef("");
  const key = `${data.snapshot ?? ""}:${data.detail ?? data.lead?.id ?? ""}:${data.focus}`;
  useEffect(() => {
    if (!data.snapshot || last.current === key) return;
    last.current = key;
    void submit(
      {
        intent: data.detail ? "evidence" : "exposure",
        review: data.snapshot,
        section: data.detail ?? "",
      },
      { method: "post", action: ANALYTICS_PATH }
    );
  }, [data.snapshot, data.detail, key, submit]);
  return null;
}

function FocusControl({ data }: { data: WeeklyReviewView }) {
  const fetcher = useFetcher();
  return (
    <fetcher.Form
      method="post"
      className="flex flex-wrap gap-1.5"
      aria-label="Weekly insight focus"
    >
      <input type="hidden" name="intent" value="focus" />
      {focusOptions.map(([value, name]) => (
        <Button
          key={value}
          type="submit"
          name="focus"
          value={value}
          variant={data.focus === value ? "default" : "outline"}
          aria-pressed={data.focus === value}
          className="h-auto min-h-11 max-w-full shrink text-start wrap-anywhere whitespace-normal"
        >
          {name}
        </Button>
      ))}
    </fetcher.Form>
  );
}

function ReviewFeedback({ data }: { data: WeeklyReviewView }) {
  const fetcher = useFetcher<{ ok?: boolean }>();
  if (!data.snapshot || !data.lead) return null;
  return (
    <fetcher.Form
      method="post"
      className="text-text-secondary flex flex-wrap items-center gap-1 text-xs"
    >
      <input type="hidden" name="review" value={data.snapshot} />
      <input type="hidden" name="candidate" value={data.lead.id} />
      {fetcher.data?.ok ? (
        <span role="status">Feedback saved</span>
      ) : (
        <>
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            name="intent"
            value="useful"
            className="bg-surface min-h-11"
          >
            Useful
          </Button>
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            name="intent"
            value="irrelevant"
            className="bg-surface min-h-11"
          >
            Irrelevant
          </Button>
        </>
      )}
      <Button
        type="submit"
        variant="ghost"
        size="sm"
        name="intent"
        value="hide"
        className="bg-surface min-h-11"
      >
        Hide finding
      </Button>
    </fetcher.Form>
  );
}

const findingReasons: Record<WeeklyReviewView["findingReason"], string> = {
  focus: "This activity met the threshold for your selected focus.",
  days: "This activity continued across more days in the week.",
  recent:
    "This activity had the most recent event among equally ranked findings.",
  tie: "The qualifying findings tied on activity and recency, so a stable order selected this one.",
  eligible: "This was the only activity that met the threshold.",
  none: "The review uses indexed activity from the selected week.",
};

function findingSummary(finding: Activity) {
  if (finding.family === "support") {
    return {
      label: `${measure(finding.sats, "sat")} from ${measure(finding.events, "zap receipt")}`,
      context: "Support across your account",
    };
  }
  const preview = buildContentPreview(1, finding.name);
  return {
    label: `${measure(finding.accounts, "account")} · ${measure(finding.events, replyNoun, repliesNoun)}`,
    context: preview.caption || preview.label,
  };
}

function FindingPreference({ data }: { data: WeeklyReviewView }) {
  const fetcher = useFetcher<{ ok: boolean }>();
  const confirmation = useRef<HTMLParagraphElement>(null);
  const saved = fetcher.data?.ok;
  useEffect(() => {
    if (saved) confirmation.current?.focus();
  }, [saved]);
  const [first, second] = data.comparison?.choices ?? [];
  if (!first || !second || !data.snapshot) return null;
  if (saved || data.comparison?.answered) {
    return (
      <p className="mt-3" ref={confirmation} tabIndex={-1} role="status">
        Preference saved for this week.
      </p>
    );
  }
  return (
    <fetcher.Form method="post" action={ANALYTICS_PATH} className="mt-3">
      <input type="hidden" name="intent" value="finding-preference" />
      <input type="hidden" name="review" value={data.snapshot} />
      <input type="hidden" name="focus" value={data.focus} />
      <input type="hidden" name="first" value={first.id} />
      <input type="hidden" name="second" value={second.id} />
      <fieldset
        disabled={fetcher.state !== "idle"}
        className="grid min-w-0 gap-2"
      >
        <legend className="text-text mb-2 font-medium">
          Which activity would you rather see first?
        </legend>
        {[first, second].map((finding) => {
          const { label, context } = findingSummary(finding);
          return (
            <Button
              key={finding.id}
              type="submit"
              variant="outline"
              name="choice"
              value={finding.id}
              className="h-auto min-h-11 w-full min-w-0 flex-col items-start gap-1 px-3 py-2 text-start break-words whitespace-normal"
            >
              <span>{label}</span>
              <span className="w-full font-normal wrap-anywhere">
                {context}
              </span>
            </Button>
          );
        })}
      </fieldset>
      {fetcher.data?.ok === false ? (
        <p role="status" className="mt-2">
          Couldn’t save your preference. Reopen this week and try again.
        </p>
      ) : null}
    </fetcher.Form>
  );
}

function LeadInsight({
  data,
  lead,
}: {
  data: WeeklyReviewView;
  lead: Activity;
}) {
  const support = lead.family === "support";
  const preview = buildContentPreview(1, lead.name);
  const heading = support
    ? `Zap receipts reported ${measure(lead.sats, "sat")}.`
    : `${measure(lead.accounts, "account")} replied in one conversation.`;
  return (
    <section
      className="border-border bg-surface grid gap-4 rounded-2xl border p-4 wrap-anywhere sm:p-6 lg:grid-cols-[1.15fr_1fr] lg:gap-8"
      aria-labelledby="weekly-finding"
    >
      <div className="min-w-0 space-y-3">
        <div className="text-brand-text flex items-center gap-2 text-sm font-medium">
          {support ? (
            <Zap className="shrink-0" size={16} aria-hidden />
          ) : (
            <MessageCircle className="shrink-0" size={16} aria-hidden />
          )}
          <span className="min-w-0 wrap-anywhere">
            {support ? "Support" : "Conversations"}
          </span>
        </div>
        <h2
          id="weekly-finding"
          className="text-h2 max-w-[25ch] text-balance wrap-anywhere"
        >
          {heading}
        </h2>
        <p className="text-text-secondary line-clamp-2 text-sm wrap-anywhere">
          {support
            ? `${measure(lead.events, "indexed zap receipt")} over ${measure(lead.activeDays, "day")}.`
            : `${measure(lead.events, replyNoun, repliesNoun)} over ${measure(lead.activeDays, "day")} · ${preview.caption || preview.label}`}
        </p>
        <AnalyticsLink
          className="bg-action-primary text-action-primary-foreground focus-ring inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium"
          to={sectionUrl(data, lead.family, 1, support ? undefined : lead.id)}
          viewTransition
          restoreFocusOnBack="weekly-finding"
        >
          <span className="min-w-0 wrap-anywhere">
            {support
              ? `Inspect ${measure(lead.events, "receipt")}`
              : `Read ${measure(lead.events, "reply", "replies")}`}
          </span>
          <ArrowDownRight className="shrink-0" aria-hidden size={16} />
        </AnalyticsLink>
        <ReviewSource data={data} />
        <details className="text-text-secondary text-sm">
          <summary className="focus-ring w-fit cursor-pointer py-3.5">
            Why this finding?
          </summary>
          <p>{findingReasons[data.findingReason]}</p>
          {data.comparison ? (
            <FindingPreference
              key={`${data.snapshot ?? ""}:${data.focus}`}
              data={data}
            />
          ) : null}
        </details>
      </div>
      <ReviewChart
        buckets={lead.buckets}
        observed={data[lead.family] === "observed"}
        days={data.window.days}
        unit={support ? "sats" : "replies"}
        title={support ? zapSeriesLabel : "Replies to this thread by day"}
      />
    </section>
  );
}

function EvidenceLinks({ data }: { data: WeeklyReviewView }) {
  return (
    <nav
      aria-label="Explore weekly analytics"
      className="grid gap-3 sm:grid-cols-3"
    >
      {familyOptions.map(([family, title]) => {
        const support = family === "support";
        const detail = support
          ? data.sats === null
            ? coverageText(data.support)
            : `${measure(data.sats, "sat")} · ${measure(data.receiptCount ?? 0, "receipt")}`
          : data.replyCount === null
            ? coverageText(data.conversations)
            : `${measure(data.replyCount, replyNoun, repliesNoun)} · ${measure(data.threadCount ?? 0, "thread")}`;
        return (
          <Link
            className="border-border focus-ring hover:bg-surface-hover flex min-h-16 items-center gap-3 rounded-xl border px-4 py-3"
            key={family}
            to={sectionUrl(data, family)}
            viewTransition
          >
            {support ? (
              <Zap size={18} aria-hidden />
            ) : (
              <MessageCircle size={18} aria-hidden />
            )}
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{title}</span>
              <span className="text-text-secondary text-sm">{detail}</span>
            </span>
            <ArrowRight size={17} aria-hidden />
          </Link>
        );
      })}
      <Link
        className="border-border focus-ring hover:bg-surface-hover flex min-h-16 items-center gap-3 rounded-xl border px-4 py-3"
        to={sectionUrl(data, "audience")}
        viewTransition
      >
        <UsersRound size={18} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Audience</span>
          <span className="text-text-secondary text-sm">
            {data.audience
              ? measure(data.audience.active, "replying account")
              : coverageText(data.conversations)}
          </span>
        </span>
        <ArrowRight size={17} aria-hidden />
      </Link>
    </nav>
  );
}

function EvidenceChart({
  data,
  section,
}: {
  data: WeeklyReviewView;
  section: Family;
}) {
  const support = section === "support";
  const buckets = support
    ? data.totals?.satsDays
    : (data.thread?.buckets ?? data.totals?.replyDays);
  if (!buckets) return null;
  return (
    <ReviewChart
      buckets={buckets}
      days={data.window.days}
      observed={data[section] === "observed"}
      unit={support ? "sats" : "replies"}
      title={support ? zapSeriesLabel : "Replies by day"}
    />
  );
}

function SupportParticipants({
  profile,
  lookback,
}: {
  profile: NonNullable<WeeklyReviewView["supportProfile"]>;
  lookback: number;
}) {
  return (
    <dl className="border-border bg-surface grid gap-3 rounded-xl border p-4 sm:grid-cols-3">
      {profile.attributionAvailable ? (
        <div>
          <dt className="text-text-secondary text-sm">
            Identifiable public supporters
          </dt>
          <dd className="text-h3 tabular-nums">
            {formatter.format(profile.accounts)}
          </dd>
        </div>
      ) : null}
      {profile.returning === null ? null : (
        <div>
          <dt className="text-text-secondary text-sm">
            Also sent support in the preceding {measure(lookback, "week")}
          </dt>
          <dd className="text-h3 tabular-nums">
            {formatter.format(profile.returning)}
          </dd>
        </div>
      )}
      {profile.largestShare === null ? null : (
        <div>
          <dt className="text-text-secondary text-sm">
            Share from largest receipt
          </dt>
          <dd className="text-h3 tabular-nums">
            {new Intl.NumberFormat(undefined, {
              style: "percent",
              maximumFractionDigits: 1,
            }).format(profile.largestShare)}
          </dd>
        </div>
      )}
    </dl>
  );
}

function ParticipationLookback({
  data,
  view,
}: {
  data: WeeklyReviewView;
  view: "audience" | "support";
}) {
  return (
    <Form
      method="get"
      action={ANALYTICS_PATH}
      className="flex flex-wrap items-end gap-2"
    >
      <input type="hidden" name="view" value={view} />
      <input type="hidden" name="period" value={data.dates.from} />
      {data.snapshot ? (
        <input type="hidden" name="review" value={data.snapshot} />
      ) : null}
      {data.supportedWorks ? (
        <input type="hidden" name="rank" value={data.supportedWorks.sort} />
      ) : null}
      {data.supportedWorks?.selected ? (
        <input
          type="hidden"
          name="work"
          value={data.supportedWorks.selected.id}
        />
      ) : null}
      <label className="text-sm">
        Returning accounts lookback
        <select
          name="lookback"
          defaultValue={data.lookback}
          key={data.lookback}
          className="border-border bg-surface focus-ring block min-h-11 rounded-lg border px-3"
        >
          {participationLookbacks.map((weeks) => (
            <option key={weeks} value={weeks}>
              {measure(weeks, "week")}
            </option>
          ))}
        </select>
      </label>
      <Button variant="outline" type="submit" className="min-h-11">
        Apply lookback
      </Button>
    </Form>
  );
}
function WholeThread({ data }: { data: WeeklyReviewView }) {
  const summary = data.threadSummary;
  if (!summary) return null;
  return (
    <section className="border-border bg-surface space-y-3 rounded-xl border p-4">
      <div>
        <h3 className="text-h3">Whole thread</h3>
        <p className="text-text-secondary text-sm">
          Lifetime activity indexed by NostrMash, including other branches.
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <dt className="text-text-secondary text-sm">Thread replies</dt>
          <dd className="font-medium tabular-nums">
            {summary.reply_count.toLocaleString()}
          </dd>
        </div>
        <div>
          <dt className="text-text-secondary text-sm">Distinct participants</dt>
          <dd className="font-medium tabular-nums">
            {summary.participant_count.toLocaleString()}
          </dd>
        </div>
        <div>
          <dt className="text-text-secondary text-sm">Deepest reply level</dt>
          <dd className="font-medium tabular-nums">
            {summary.max_depth.toLocaleString()}
          </dd>
        </div>
        <div>
          <dt className="text-text-secondary text-sm">Last indexed activity</dt>
          <dd className="font-medium">
            {formatTime(data, new Date(summary.last_activity_at * 1000))}
          </dd>
        </div>
      </dl>
      <a
        className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
        href={`https://nostrmash.com/notes/${summary.root_event_id}`}
      >
        Open whole thread on NostrMash
      </a>
    </section>
  );
}

function WeeklyEvidencePage({
  data,
  section,
}: {
  data: WeeklyReviewView;
  section: Family;
}) {
  const support = section === "support";
  const status = data[section];
  const groupedReplies = new Map<string, Reply[]>();
  for (const reply of data.replies) {
    const group = groupedReplies.get(reply.root);
    if (group) group.push(reply);
    else groupedReplies.set(reply.root, [reply]);
  }
  const title = support ? "Support" : "Conversations";
  const activityScope = new URLSearchParams(data.dates);
  return (
    <section className="space-y-4">
      <AnalyticsLink
        to={data.thread ? sectionUrl(data, "conversations") : ANALYTICS_PATH}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
        viewTransition
      >
        <ArrowLeft aria-hidden size={16} />
        {data.thread ? "All conversations this week" : "Weekly review"}
      </AnalyticsLink>
      <h2 className="text-h2">{data.thread?.name ?? title}</h2>
      <ReviewSource data={data} />
      {support ? <ParticipationLookback data={data} view="support" /> : null}
      <EvidenceChart data={data} section={section} />
      <WholeThread data={data} />
      {support ? null : (
        <div className="flex flex-wrap gap-x-4">
          <AnalyticsLink
            className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
            to={`${ANALYTICS_PATH}?view=conversation-activity&${activityScope}`}
          >
            Browse mentions, quotes and your replies{" "}
            <ArrowRight size={16} aria-hidden />
          </AnalyticsLink>
          <AnalyticsLink
            className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
            to={`${ANALYTICS_PATH}?view=resurfaced&${activityScope}`}
          >
            New activity on older work <ArrowRight size={16} aria-hidden />
          </AnalyticsLink>
        </div>
      )}
      {data.archivedAt ? (
        <ArchivedEvidence data={data} section={section} />
      ) : status !== "covered" && status !== "observed" ? (
        <p>{coverageText(status)}</p>
      ) : support ? (
        <>
          <dl className="border-border bg-surface grid grid-cols-1 gap-3 rounded-xl border p-4 sm:grid-cols-3">
            {(["profile", "work", "unknown"] as const).map((target) => (
              <div key={target}>
                <dt className="text-text-secondary text-sm">
                  {target === "profile"
                    ? "Profile zaps"
                    : target === "work"
                      ? "Zaps to content"
                      : "Unknown target"}
                </dt>
                <dd className="text-h3 tabular-nums">
                  {measure(data.receiptTotals[target], "sat")}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-sm">
            {measure(data.sats ?? 0, "sat")} across{" "}
            {measure(data.receiptCount ?? 0, "indexed receipt")}. Amounts come
            from Nostr receipts.
          </p>
          {data.supportProfile ? (
            <SupportParticipants
              profile={data.supportProfile}
              lookback={data.lookback}
            />
          ) : null}
          {data.publicSupporters.length ? (
            <section
              className="border-border bg-surface space-y-3 rounded-xl border p-4"
              aria-labelledby="public-support-ranking"
            >
              <h3 id="public-support-ranking" className="text-h3">
                Recorded public supporters
              </h3>
              <p className="text-text-secondary text-sm">
                Ranked by sats in indexed receipts with a verified public sender
                and known target.
              </p>
              <ol className="divide-border divide-y">
                {data.publicSupporters.map((person) => (
                  <li
                    key={person.actor}
                    className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm"
                  >
                    <span className="font-medium">
                      {formatNpubShort(person.actor)}
                    </span>
                    <span className="text-text-secondary tabular-nums">
                      {measure(person.sats, "sat")} ·{" "}
                      {measure(person.receipts, "receipt")}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          <WeeklySupportWorks data={data} />
          <Link
            className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
            to={`${ANALYTICS_PATH}?view=trends`}
          >
            Compare support across weeks <ArrowRight size={16} aria-hidden />
          </Link>
          <section id="support-receipts" className="scroll-mt-24 space-y-1">
            <WorkReceiptHeader data={data} />
            <ul className="divide-border divide-y">
              {data.receipts.map((receipt) => (
                <li
                  key={receipt.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div>
                    <span className="block font-medium">
                      {receipt.target === "profile"
                        ? "Profile zap"
                        : receipt.target === "work"
                          ? "Content zap"
                          : "Target unavailable"}{" "}
                      · {measure(receipt.sats, "sat")}
                    </span>
                    <span className="text-text-secondary text-sm">
                      {formatTime(data, new Date(receipt.at * 1000))}
                    </span>
                  </div>
                  <a
                    className="text-link focus-ring shrink-0 text-sm"
                    href={`https://api.nostrmash.com/api/v1/events/${receipt.id}`}
                  >
                    Open receipt
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : (
        <>
          <p className="text-sm">
            {measure(
              data.thread?.events ?? data.replyCount ?? 0,
              "direct reply",
              "direct replies"
            )}{" "}
            in this {data.thread ? "thread" : "week"}.
          </p>
          {Array.from(groupedReplies, ([root, replies]) => (
            <section
              key={root}
              className="border-border rounded-xl border p-3 sm:p-4"
            >
              <a
                className="text-link focus-ring line-clamp-2 text-sm font-medium wrap-anywhere"
                href={`https://nostrmash.com/notes/${root}`}
              >
                {replies[0]?.parent_excerpt ?? "Open public thread"}
              </a>
              {!data.thread ? (
                <AnalyticsLink
                  className="text-link focus-ring flex min-h-11 w-fit items-center gap-2 text-sm"
                  to={sectionUrl(data, "conversations", 1, root)}
                >
                  View thread analytics <ArrowRight size={16} aria-hidden />
                </AnalyticsLink>
              ) : null}
              <ul className="divide-border mt-2 divide-y">
                {replies.map((reply) => (
                  <li key={reply.id} className="py-2">
                    <p className="text-text-secondary text-xs">
                      {formatNpubShort(reply.actor)} ·{" "}
                      {formatTime(data, new Date(reply.at * 1000))}
                    </p>
                    <p className="text-sm wrap-anywhere">
                      {reply.excerpt || "Reply without a text preview"}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-x-3">
                      <a
                        className="text-link focus-ring text-sm"
                        href={`https://nostrmash.com/notes/${reply.id}`}
                      >
                        Open reply
                      </a>
                      {reply.parent !== root ? (
                        <a
                          className="text-link focus-ring text-sm"
                          href={`https://nostrmash.com/notes/${reply.parent}`}
                        >
                          Open parent
                        </a>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
      {data.page > 1 || data.hasNextPage ? (
        <nav
          className="flex items-center gap-4 text-sm"
          aria-label="Evidence pages"
        >
          {data.page > 1 ? (
            <Link
              className="text-link focus-ring"
              to={
                support
                  ? weeklySupportUrl(
                      data,
                      data.page - 1,
                      data.supportedWorks?.selected?.id
                    )
                  : sectionUrl(data, section, data.page - 1, data.thread?.id)
              }
            >
              Previous page
            </Link>
          ) : null}
          <span>Page {data.page}</span>
          {data.hasNextPage ? (
            <Link
              className="text-link focus-ring"
              to={
                support
                  ? weeklySupportUrl(
                      data,
                      data.page + 1,
                      data.supportedWorks?.selected?.id
                    )
                  : sectionUrl(data, section, data.page + 1, data.thread?.id)
              }
            >
              Next page
            </Link>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}

function ArchivedEvidence({
  data,
  section,
}: {
  data: WeeklyReviewView;
  section: Family;
}) {
  const total =
    section === "support"
      ? data.receiptCount === null || data.sats === null
        ? null
        : `${measure(data.sats, "sat")} across ${measure(data.receiptCount, "indexed receipt")}`
      : data.replyCount === null
        ? null
        : measure(data.replyCount, replyNoun, repliesNoun);
  return (
    <div className="border-border bg-surface space-y-1 rounded-xl border p-4">
      {total ? <p className="font-medium">{total}</p> : null}
      <p className="text-text-secondary text-sm">
        Archived totals · Detailed evidence has expired.
      </p>
    </div>
  );
}

function IndexedFollowers({ data }: { data: WeeklyReviewView }) {
  const latest = data.followers.at(-1);
  const first = data.followers[0];
  return (
    <section className="border-border bg-surface space-y-3 rounded-xl border p-4">
      <h3 className="font-medium">Indexed followers</h3>
      {latest ? (
        <>
          <p className="text-h2 tabular-nums">
            {formatter.format(latest.count)}
          </p>
          <p className="text-text-secondary text-sm">
            Checked {formatTime(data, new Date(latest.checkedAt))} · NostrMash
          </p>
          {data.followerComparisonHeld ? (
            <p className="text-text-secondary text-sm">
              Graph coverage changed. Saved counts are shown individually.
            </p>
          ) : first && first.checkedAt !== latest.checkedAt ? (
            <p className="text-sm">
              {new Intl.NumberFormat(undefined, {
                signDisplay: "exceptZero",
              }).format(latest.count - first.count)}{" "}
              in the indexed count since{" "}
              {formatTime(data, new Date(first.checkedAt))}
            </p>
          ) : null}
          <details>
            <summary className="focus-ring text-sm">
              View dated observations
            </summary>
            <dl className="divide-border divide-y">
              {data.followers
                .slice()
                .reverse()
                .map((point) => (
                  <div
                    key={point.checkedAt}
                    className="flex items-center justify-between gap-3 py-2 text-sm"
                  >
                    <dt>{formatTime(data, new Date(point.checkedAt))}</dt>
                    <dd className="tabular-nums">
                      {formatter.format(point.count)}
                    </dd>
                  </div>
                ))}
            </dl>
          </details>
        </>
      ) : (
        <p className="text-text-secondary text-sm">
          Follower history starts with the first indexed observation.
        </p>
      )}
      <AnalyticsLink
        to={`${ANALYTICS_PATH}?view=followers`}
        restoreFocusOnBack="audience-follower-trends"
        className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
      >
        Explore follower trends <ArrowRight size={14} aria-hidden />
      </AnalyticsLink>
    </section>
  );
}

function CombinedParticipation({ data }: { data: WeeklyReviewView }) {
  const participation = data.participation;
  if (!participation) return null;
  return (
    <section className="space-y-3">
      <h3 className="text-h3">Participation across replies and zaps</h3>
      <p className="text-text-secondary text-sm">
        Counts each public key once across direct replies and publicly
        attributed zap receipts.
      </p>
      {participation.archivedAt ? (
        <p className="text-text-secondary text-xs">
          Archived totals · Saved{" "}
          {formatTime(data, new Date(participation.archivedAt))}
        </p>
      ) : null}
      <dl className="border-border bg-surface grid gap-3 rounded-xl border p-4 sm:grid-cols-3">
        <div>
          <dt className="text-text-secondary text-sm">
            Distinct public accounts
          </dt>
          <dd className="text-h3 tabular-nums">
            {formatter.format(participation.active)}
          </dd>
        </div>
        {participation.returning !== null &&
        participation.firstObserved !== null ? (
          <>
            <div>
              <dt className="text-text-secondary text-sm">
                Returning accounts
              </dt>
              <dd className="text-h3 tabular-nums">
                {formatter.format(participation.returning)}
              </dd>
            </div>
            <div>
              <dt className="text-text-secondary text-sm">
                First observed in this lookback
              </dt>
              <dd className="text-h3 tabular-nums">
                {formatter.format(participation.firstObserved)}
              </dd>
            </div>
          </>
        ) : null}
      </dl>
      <p className="text-text-secondary text-sm">
        {participation.comparable
          ? participation.returning === null
            ? "Small groups are hidden."
            : `Returning accounts also participated in the preceding ${measure(data.lookback, "week")}.`
          : `The comparison needs confirmed coverage for both sources across this week and the preceding ${measure(data.lookback, "week")}.`}
      </p>
      <ReviewChart
        buckets={participation.daily}
        days={data.window.days}
        unit="accounts"
        title="Distinct public accounts by day"
        observed={participation.observed}
      />
    </section>
  );
}

function TopRepliers({ data }: { data: WeeklyReviewView }) {
  const [sort, setSort] = useState<"regular" | "replies">("regular");
  if (!data.repliers || data.repliers.count === 0) return null;
  const rows =
    sort === "regular" ? data.repliers.byBreadth : data.repliers.byReplies;
  return (
    <section className="border-border bg-surface space-y-3 rounded-xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-h3">Top repliers</h3>
        <label className="text-sm">
          <span className="sr-only">Rank replying accounts by</span>
          <select
            className="border-border bg-surface focus-ring min-h-11 rounded-lg border px-2"
            value={sort}
            onChange={(event) =>
              setSort(event.target.value === "replies" ? "replies" : "regular")
            }
          >
            <option value="regular">Regular participants</option>
            <option value="replies">Most replies</option>
          </select>
        </label>
      </div>
      <p className="text-text-secondary text-sm">
        {data.repliers.regular === null
          ? "Regular participants replied to multiple posts across multiple days."
          : `${data.repliers.regular} of ${data.repliers.count} replying accounts contributed across multiple posts and days.`}
        {data.repliers.status === "observed"
          ? " Counts reflect recorded public activity."
          : ""}
      </p>
      {rows.length ? (
        <ul
          className="divide-border divide-y"
          aria-label="Ranked replying accounts"
        >
          {rows.map((row) => (
            <li
              key={row.actor}
              className="flex flex-wrap items-center justify-between gap-x-3 py-1 text-sm"
            >
              <span className="font-medium">{formatNpubShort(row.actor)}</span>
              <span className="text-text-secondary tabular-nums">
                {measure(row.works, "post")} · {measure(row.days, "day")} ·{" "}
                {measure(row.replies, "reply", "replies")}
              </span>
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center gap-1"
                to={sectionUrl(data, "conversations", 1, row.root)}
                restoreFocusOnBack={`top-replier-${row.actor}`}
              >
                Latest conversation <ArrowRight size={14} aria-hidden />
              </AnalyticsLink>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">
          No regular participants in the measured activity.
        </p>
      )}
    </section>
  );
}

function AudiencePage({
  data,
  topAccountsAvailable,
}: {
  data: WeeklyReviewView;
  topAccountsAvailable?: boolean;
}) {
  return (
    <section className="space-y-4">
      <AnalyticsLink
        to={ANALYTICS_PATH}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Weekly review
      </AnalyticsLink>
      <h2 className="text-h2">Audience</h2>
      <ReviewSource data={data} />
      <IndexedFollowers data={data} />
      <ParticipationLookback data={data} view="audience" />
      <CombinedParticipation data={data} />
      {topAccountsAvailable ? (
        <AnalyticsLink
          to={`${ANALYTICS_PATH}?view=accounts`}
          className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
          restoreFocusOnBack="audience-top-accounts"
        >
          Top accounts <ArrowRight size={16} aria-hidden />
        </AnalyticsLink>
      ) : null}
      <TopRepliers key={data.window.start} data={data} />
      <AnalyticsLink
        to={`${ANALYTICS_PATH}?view=follower-activity`}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
        restoreFocusOnBack="audience-follower-activity"
      >
        Follower activity windows <ArrowRight size={16} aria-hidden />
      </AnalyticsLink>
      <AnalyticsLink
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
        to={`${ANALYTICS_PATH}?view=series`}
      >
        Participation by series <ArrowRight size={16} aria-hidden />
      </AnalyticsLink>
      <AnalyticsLink
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
        to={`${ANALYTICS_PATH}?view=trends`}
      >
        Compare participation across weeks <ArrowRight size={16} aria-hidden />
      </AnalyticsLink>
      {data.audience ? (
        <>
          <dl className="border-border bg-surface grid gap-3 rounded-xl border p-4 sm:grid-cols-3">
            <div>
              <dt className="text-text-secondary text-sm">
                Accounts that replied
              </dt>
              <dd className="text-h3 tabular-nums">
                {formatter.format(data.audience.active)}
              </dd>
            </div>
            {data.audience.returning === null ? null : (
              <div>
                <dt className="text-text-secondary text-sm">
                  Also replied in the preceding {measure(data.lookback, "week")}
                </dt>
                <dd className="text-h3 tabular-nums">
                  {formatter.format(data.audience.returning)}
                </dd>
              </div>
            )}
            {data.audience.onlyThisWeek === null ? null : (
              <div>
                <dt className="text-text-secondary text-sm">
                  Observed only this week
                </dt>
                <dd className="text-h3 tabular-nums">
                  {formatter.format(data.audience.onlyThisWeek)}
                </dd>
              </div>
            )}
          </dl>
          <p className="text-text-secondary text-sm">
            {data.audience.returning === null
              ? "The comparison appears when the entire lookback has confirmed indexed evidence."
              : "Counts use distinct public keys across direct replies within the selected lookback."}
          </p>
          <Link
            className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
            to={sectionUrl(data, "conversations")}
          >
            Read the conversations <ArrowRight size={16} aria-hidden />
          </Link>
        </>
      ) : data.archivedAt ? (
        <p className="text-text-secondary text-sm">
          Detailed participation has expired for this week. Account trends shows
          its archived totals.
        </p>
      ) : (
        <p>{coverageText(data.conversations)}</p>
      )}
    </section>
  );
}

function PreviousWeeklyReviews({ data }: { data: WeeklyReviewView }) {
  if (data.history.length === 0) return null;
  return (
    <nav
      className="border-border space-y-3 border-t pt-4"
      aria-label="Previous weekly reviews"
    >
      <h2 className="font-medium">Previous weeks</h2>
      <ul className="flex flex-wrap gap-2">
        {data.history.map((week) => (
          <li key={week.id}>
            <Link
              className="border-border hover:bg-surface-hover focus-ring inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm"
              to={`${ANALYTICS_PATH}?review=${week.id}`}
              aria-current={week.id === data.snapshot ? "page" : undefined}
            >
              {week.label} <ArrowRight size={14} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function WeeklyCorrection({ data }: { data: WeeklyReviewView }) {
  if (!data.correction) return null;
  const { checkedAt, changes } = data.correction;
  const names = {
    replies: "Direct replies",
    receipts: "Zap receipts",
    sats: "Sats",
  };
  return (
    <details className="border-border bg-surface rounded-lg border px-3 text-sm">
      <summary className="focus-ring w-fit cursor-pointer py-3">
        Indexed totals updated ·{" "}
        <time dateTime={checkedAt}>
          {formatTime(data, new Date(checkedAt))}
        </time>
      </summary>
      <dl className="space-y-1 pb-3">
        {changes.map(({ metric, previous, current }) => (
          <div className="flex flex-wrap justify-between gap-x-3" key={metric}>
            <dt>{names[metric]}</dt>
            <dd className="tabular-nums">
              {formatter.format(previous)} to {formatter.format(current)}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function WeeklyReviewTiming({
  data,
}: {
  data: Pick<WeeklyReviewView, "firstReviewTiming" | "window" | "provenance">;
}) {
  if (!data.firstReviewTiming) return null;
  const { nextWeekEndsAt, nextCheckAt } = data.firstReviewTiming;
  const retainedFrom = data.provenance?.coverage.retained_from;
  return (
    <dl className="text-text-secondary grid gap-x-4 gap-y-2 py-2 text-sm sm:grid-cols-2">
      <div>
        <dt className="text-text font-medium">Next check</dt>
        <dd>
          {nextCheckAt ? (
            <time dateTime={nextCheckAt}>
              {formatTime(data, new Date(nextCheckAt))}
            </time>
          ) : (
            "Waiting to be checked"
          )}
        </dd>
      </div>
      <div>
        <dt className="text-text font-medium">Next full week closes</dt>
        <dd>
          <time dateTime={nextWeekEndsAt}>
            {formatTime(data, new Date(nextWeekEndsAt))}
          </time>
        </dd>
      </div>
      {retainedFrom !== undefined ? (
        <div>
          <dt className="text-text font-medium">Raw evidence retained from</dt>
          <dd>{formatTime(data, new Date(retainedFrom * 1000))}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function WeeklyReviewStatus({ data }: { data: WeeklyReviewView }) {
  return (
    <section
      className={cn(
        "border-border bg-surface rounded-xl border p-4 sm:p-6",
        data.reviewState === "pending" && "border-dashed"
      )}
    >
      <h2 className="text-h3">
        {data.archivedAt
          ? "Archived weekly totals"
          : data.reviewState === "pending"
            ? "Weekly measurements pending"
            : data.hasHidden
              ? "Findings hidden"
              : "No standout this week"}
      </h2>
      <p className="text-text-secondary mb-2 text-sm">
        {data.archivedAt
          ? "Available totals appear below with their last check."
          : data.reviewState === "pending"
            ? "Any saved measurements appear below with their last check."
            : "Open Conversations or Support to inspect the week."}
      </p>
      <ReviewSource data={data} />
      <WeeklyReviewTiming data={data} />
      {data.lastFinding ? (
        <Link
          className="text-link focus-ring mt-2 inline-flex min-h-11 w-fit flex-wrap items-center gap-x-1.5 text-sm wrap-anywhere"
          to={`${ANALYTICS_PATH}?review=${data.lastFinding.id}`}
        >
          Last standout ·{" "}
          {data.lastFinding.family === "support" ? "Support" : "Conversations"}{" "}
          · {data.lastFinding.label}
          <ArrowRight size={14} aria-hidden />
        </Link>
      ) : null}
    </section>
  );
}

export function WeeklyAnalyticsPage({
  data,
  topAccountsAvailable,
}: {
  data: WeeklyReviewView;
  topAccountsAvailable?: boolean;
}) {
  const undo = useFetcher();
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  return (
    <div className="text-text mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-4 px-4 py-6 wrap-anywhere sm:gap-5">
      {!data.isHistorical && (data.detail || evidenceOpen) ? (
        <ReviewExposure data={data} />
      ) : null}
      <PageHeader
        title="Analytics"
        subtitle={`Weekly review · ${data.window.label} · ${data.window.timezone}`}
      />
      {data.detail === "audience" ? (
        <AudiencePage data={data} topAccountsAvailable={topAccountsAvailable} />
      ) : data.detail ? (
        <WeeklyEvidencePage data={data} section={data.detail} />
      ) : (
        <>
          <AnalyticsPerformanceOverview
            key={`${data.window.start}-${data.focus}`}
            data={data.performance}
            paid
            window={data.window}
            support={{
              sats: data.sats,
              receipts: data.receiptCount,
              days: data.overviewTotals?.satsDays,
              covered: data.support === "covered",
            }}
            replies={{
              value: data.replyCount,
              days: data.overviewTotals?.replyDays,
              covered: data.conversations === "covered",
            }}
            repeatAccounts={data.repeatAccounts}
            goal={data.focus}
          />
          <ContentOpportunities
            items={data.opportunities}
            timezone={data.window.timezone}
          />
          <QueuePerformance
            rows={data.queuePerformance}
            timezone={data.window.timezone}
            overview
          />
          {data.isHistorical ? (
            <Link
              to={ANALYTICS_PATH}
              className="text-link focus-ring w-fit text-sm"
            >
              ← Latest week
            </Link>
          ) : (
            <FocusControl data={data} />
          )}
          <details
            className="border-border space-y-3 rounded-xl border p-4"
            onToggle={(event) => setEvidenceOpen(event.currentTarget.open)}
          >
            <summary className="focus-ring min-h-11 cursor-pointer py-2 font-medium">
              Weekly evidence and history
            </summary>
            {data.lead ? (
              <LeadInsight data={data} lead={data.lead} />
            ) : (
              <WeeklyReviewStatus data={data} />
            )}
            <WeeklyCorrection data={data} />
            <EvidenceLinks data={data} />
            <WeeklyCoverageDetails totals={data} provenance={data.provenance} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
                to={`${ANALYTICS_PATH}?view=trends`}
              >
                Account trends <ArrowRight size={16} aria-hidden />
              </AnalyticsLink>
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
                to={`${ANALYTICS_PATH}?view=engagement`}
              >
                Engagement over time <ArrowRight size={16} aria-hidden />
              </AnalyticsLink>
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
                to={`${ANALYTICS_PATH}?view=content`}
                viewTransition
              >
                Content and post history <ArrowRight aria-hidden size={16} />
              </AnalyticsLink>
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
                to="/dashboard/analytics?view=publishing"
              >
                Publishing &amp; distribution{" "}
                <ArrowRight aria-hidden size={16} />
              </AnalyticsLink>
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
                to="/dashboard/analytics?view=patterns"
              >
                Topics &amp; timing <ArrowRight aria-hidden size={16} />
              </AnalyticsLink>
              {data.isHistorical ? null : (
                <ReviewFeedback key={data.lead?.id} data={data} />
              )}
              {!data.isHistorical && data.hasHidden ? (
                <undo.Form method="post">
                  <Button
                    type="submit"
                    variant="outline"
                    name="intent"
                    value="restore"
                    className="min-h-11"
                  >
                    Restore hidden findings
                  </Button>
                </undo.Form>
              ) : null}
            </div>
            <PreviousWeeklyReviews data={data} />
          </details>
        </>
      )}
    </div>
  );
}

export function BasicAnalyticsPage({ data }: { data: BasicAnalyticsView }) {
  const { window } = data;
  return (
    <div className="text-text mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-5 px-4 py-6 wrap-anywhere">
      <PageHeader
        title="Analytics"
        subtitle={`Weekly overview · ${window.label} · ${window.timezone}`}
        meta={
          <span className="text-text-secondary text-xs">
            {formatNpubShort(data.pubkey)}
          </span>
        }
      />
      <AnalyticsPerformanceOverview
        key={window.start}
        data={data.performance}
        paid={false}
        window={window}
        support={{
          sats: data.totals?.sats ?? null,
          receipts: data.totals?.receipts ?? null,
          days: data.totals?.satsDays,
          covered: data.totals?.support === "covered",
        }}
        replies={{
          value: data.totals?.replies ?? null,
          days: data.totals?.replyDays,
          covered: data.totals?.conversations === "covered",
        }}
      />
      <WeeklyReviewTiming data={data} />
      <ReviewSource data={data} />
      <WeeklyCoverageDetails
        totals={data.totals}
        provenance={data.provenance}
      />
      <div className="border-border flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
        <div>
          <h2 className="font-medium">Explore in-depth Analytics</h2>
          <p className="text-text-secondary text-sm">
            Paid plans include personalized findings, conversation and zap
            breakdowns, and post history.
          </p>
        </div>
        <Link
          to="/plans"
          className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
        >
          View plans <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
    </div>
  );
}
