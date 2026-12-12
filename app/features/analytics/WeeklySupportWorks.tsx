import { ArrowRight } from "lucide-react";
import { Form, Link } from "react-router";

import { Button } from "~/components/ui/button";

import type { WeeklyReviewView } from "./weekly-review.server";

type Works = NonNullable<WeeklyReviewView["supportedWorks"]>;
const path = "/dashboard/analytics";
const number = new Intl.NumberFormat("en");
const percent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
const goalSats = new Intl.NumberFormat("en", { maximumFractionDigits: 3 });

export function weeklySupportUrl(data: WeeklyReviewView, page = 1, work = "") {
  const search = new URLSearchParams({
    view: "support",
    period: data.dates.from,
    lookback: String(data.lookback),
  });
  if (data.snapshot) search.set("review", data.snapshot);
  if (data.supportedWorks) search.set("rank", data.supportedWorks.sort);
  if (page > 1) search.set("page", String(page));
  if (work) search.set("work", work);
  return `${path}?${search}#support-receipts`;
}

function WorkSignals({ work }: { work: Works["items"][number] }) {
  const signals = [
    ["Sats", work.sats],
    ["Receipts", work.receipts],
    ["Public supporters", work.supporters],
    ["Returning", work.returning],
  ] as const;
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {signals.map(([label, count]) =>
        count === null ? null : (
          <div className="flex items-baseline gap-1" key={label}>
            <dt className="text-muted">{label}</dt>
            <dd className="font-medium tabular-nums">{number.format(count)}</dd>
          </div>
        )
      )}
    </dl>
  );
}

export function WeeklySupportWorks({ data }: { data: WeeklyReviewView }) {
  const works = data.supportedWorks;
  if (!works?.items.length) return null;
  const max = Math.max(works.items[0]?.[works.sort] ?? 0, 1);
  return (
    <section className="border-border bg-surface min-w-0 space-y-3 rounded-xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h3 className="text-h3">Support by work</h3>
        <Form
          method="get"
          action={path}
          className="flex flex-wrap items-end gap-2"
        >
          <input type="hidden" name="view" value="support" />
          <input type="hidden" name="period" value={data.dates.from} />
          <input type="hidden" name="lookback" value={data.lookback} />
          {data.snapshot ? (
            <input type="hidden" name="review" value={data.snapshot} />
          ) : null}
          <label className="block text-xs">
            Rank by
            <select
              className="border-border bg-surface focus-ring block min-h-11 rounded-lg border px-3 text-sm"
              name="rank"
              defaultValue={works.sort}
              key={works.sort}
            >
              <option value="sats">Sats</option>
              <option value="receipts">Receipts</option>
              {works.attributionAvailable ? (
                <option value="supporters">Public supporters</option>
              ) : null}
              {works.canRankReturning ? (
                <option value="returning">Returning supporters</option>
              ) : null}
            </select>
          </label>
          <Button type="submit" variant="outline" className="min-h-11">
            Apply
          </Button>
        </Form>
      </div>
      <ul className="divide-border divide-y">
        {works.items.map((work) => (
          <li key={work.id} className="min-w-0 space-y-2 py-3">
            <Link
              to={weeklySupportUrl(data, 1, work.id)}
              className="text-link focus-ring flex min-h-11 items-center justify-between gap-3 font-medium"
              aria-current={works.selected?.id === work.id ? "true" : undefined}
            >
              <span className="line-clamp-2 min-w-0 wrap-anywhere">
                {work.title}
              </span>
              <ArrowRight size={16} className="shrink-0" aria-hidden />
            </Link>
            <WorkSignals work={work} />
            {work[works.sort] === null ? null : (
              <div className="bg-border h-1.5 rounded-full" aria-hidden>
                <div
                  className="bg-brand-strong h-full rounded-full"
                  style={{ width: `${((work[works.sort] ?? 0) / max) * 100}%` }}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      {works.total > works.items.length ? (
        <p className="text-muted text-xs">
          Top {works.items.length} of {works.total} works with indexed receipts.
        </p>
      ) : null}
      <details className="text-muted space-y-2 text-sm">
        <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center">
          How supporter counts work
        </summary>
        <p>
          An account is returning if it sent a public zap to this work this week
          and also sent you public support the previous local week. Anonymous
          receipts contribute to sats and receipt totals.
        </p>
        <p>
          {works.lookbackAvailable
            ? "Returning counts are shown where neither group contains one to four public accounts."
            : "Returning counts require confirmed coverage and public attribution for both weeks."}
        </p>
      </details>
    </section>
  );
}

export function WorkReceiptHeader({ data }: { data: WeeklyReviewView }) {
  const work = data.supportedWorks?.selected;
  if (!work) return <h3 className="text-h3">All receipts</h3>;
  const goal = data.supportGoal;
  return (
    <div className="space-y-2">
      <Link
        className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
        to={weeklySupportUrl(data)}
      >
        Show all receipts
      </Link>
      <h3 className="text-h3 wrap-anywhere">Receipts for {work.title}</h3>
      <WorkSignals work={work} />
      {goal ? (
        <div className="border-border bg-surface space-y-2 rounded-lg border p-3">
          <h4 className="text-sm font-medium">Zap goal</h4>
          <p className="text-sm tabular-nums">
            {goalSats.format(goal.raised_sats)} of{" "}
            {goalSats.format(goal.amount_msats / 1000)} sats raised
          </p>
          <progress
            aria-label="Zap goal progress"
            className="accent-brand-strong block h-2 w-full"
            max={goal.amount_msats / 1000}
            value={Math.min(goal.raised_sats, goal.amount_msats / 1000)}
          />
          <p className="text-muted text-xs">
            Lifetime progress indexed by NostrMash.
          </p>
          <a
            className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
            href={`https://nostrmash.com/notes/${goal.event_id}`}
          >
            Open zap goal
          </a>
        </div>
      ) : null}
      {work.largestShare === null ? null : (
        <p className="text-muted text-sm">
          {percent.format(work.largestShare)} of this work’s sats came from its
          largest receipt.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <a
          className="text-link focus-ring inline-flex min-h-11 items-center"
          href={`https://nostrmash.com/notes/${work.id}`}
        >
          Open on NostrMash
        </a>
        {work.tracked ? (
          <Form method="post" action={path}>
            <input type="hidden" name="event" value={work.id} />
            <input type="hidden" name="metric" value="zaps" />
            <input type="hidden" name="hours" value="168" />
            <Button
              className="min-h-11"
              name="intent"
              value="analytics-follow-up"
              type="submit"
              variant="outline"
            >
              Draft a follow-up
            </Button>
          </Form>
        ) : null}
      </div>
    </div>
  );
}
