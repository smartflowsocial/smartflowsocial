import { ArrowLeft, ArrowRight } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import {
  AnalyticsLink,
  AnalyticsPeriodField,
  analyticsPath,
} from "./AnalyticsNavigation";
import {
  relayOutcomeNames,
  relayOutcomes,
  relayReportPageSize,
  relayReportUrl,
  type RelayOutcome,
} from "./relay-report";
import type { RelayReportView } from "./relay-report.server";

const colors: Record<RelayOutcome, string> = {
  ACCEPTED: "bg-primary",
  FAILED: "bg-red-600 dark:bg-red-400",
  TIMEOUT: "bg-amber-500 dark:bg-amber-400",
  PENDING: "bg-slate-400",
};
const count = new Intl.NumberFormat("en");
const link =
  "text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm";
const input =
  "border-border bg-surface focus-ring block min-h-11 w-full rounded-lg border px-3";

function RelayTime({ at, date }: { at: string; date: Intl.DateTimeFormat }) {
  return <time dateTime={at}>{date.format(new Date(at))}</time>;
}

function RelayReportSummary({ data }: { data: RelayReportView }) {
  return (
    <section
      aria-labelledby="relay-outcomes"
      className="border-border bg-surface space-y-3 rounded-xl border p-4"
    >
      <h2 className="text-h3" id="relay-outcomes">
        {count.format(data.total)} recorded attempts
      </h2>
      {data.total ? (
        <div
          aria-hidden="true"
          className="bg-border flex h-3 overflow-hidden rounded-full"
        >
          {relayOutcomes.map((outcome) => (
            <div
              key={outcome}
              className={colors[outcome]}
              style={{
                width: `${(100 * (data.totals[outcome] ?? 0)) / data.total}%`,
              }}
            />
          ))}
        </div>
      ) : null}
      <nav
        aria-label="Filter by SmartFlow outcome"
        className="flex flex-wrap gap-2"
      >
        <AnalyticsLink
          to={relayReportUrl({ ...data, outcome: null, page: 1 })}
          aria-current={data.outcome === null ? "true" : undefined}
          className="border-border aria-current:border-primary aria-current:text-primary focus-ring inline-flex min-h-11 items-center rounded-full border px-3 text-sm font-medium"
        >
          All outcomes
        </AnalyticsLink>
        {relayOutcomes.map((outcome) => (
          <AnalyticsLink
            key={outcome}
            className="border-border aria-current:border-primary aria-current:text-primary focus-ring inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm"
            to={relayReportUrl({ ...data, outcome, page: 1 })}
            aria-current={data.outcome === outcome ? "true" : undefined}
          >
            <span
              aria-hidden="true"
              className={`size-2 rounded-full ${colors[outcome]}`}
            />
            {relayOutcomeNames[outcome]}
            <span className="font-medium tabular-nums">
              {count.format(data.totals[outcome] ?? 0)}
            </span>
          </AnalyticsLink>
        ))}
      </nav>
    </section>
  );
}

function PublicRelaySighting({
  result,
  date,
}: {
  result: NonNullable<RelayReportView["sighting"]>;
  date: Intl.DateTimeFormat;
}) {
  return (
    <div
      id={`sighting-${result.attemptId}`}
      className="bg-surface-hover space-y-1 rounded-lg p-3 text-sm"
      role="status"
    >
      <p className="font-medium">Public relay sighting from NostrMash</p>
      {result.seenAt ? (
        <p>
          Observed <RelayTime at={result.seenAt} date={date} />
          {result.beforeRecorded ? " · Before SmartFlow saved this record" : ""}
        </p>
      ) : (
        <p>
          {result.available
            ? "No indexed sighting for this relay."
            : "NostrMash sightings are unavailable."}
        </p>
      )}
      <p className="text-muted text-xs">
        Checked <RelayTime at={result.checkedAt} date={date} />
      </p>
    </div>
  );
}

function RelayAttempt({
  item,
  data,
  date,
}: {
  item: RelayReportView["items"][number];
  data: RelayReportView;
  date: Intl.DateTimeFormat;
}) {
  const preview = data.previews[item.eventId];
  const kind =
    item.kind === 30023 ? "Article" : item.kind === 1 ? "Note" : "Event";
  const fallback = `${kind} ${item.eventId.slice(0, 8)}`;
  const title = preview?.warning
    ? "Content warning"
    : preview?.caption.length
      ? preview.caption
      : fallback;
  const checked = data.sighting?.attemptId === item.id ? data.sighting : null;
  return (
    <li className="min-w-0 space-y-2 p-3 sm:p-4">
      <div className="flex items-start gap-3">
        {preview?.thumbnail ? (
          <img
            src={preview.thumbnail.url}
            alt={preview.thumbnail.alt}
            loading="lazy"
            className="size-11 shrink-0 rounded-lg object-cover"
          />
        ) : null}
        <div className="min-w-0 space-y-1">
          <p className="line-clamp-2 font-medium wrap-anywhere">{title}</p>
          <p className="text-muted text-sm">
            {relayOutcomeNames[item.status]} · Saved{" "}
            <RelayTime at={item.createdAt} date={date} />
          </p>
          {item.receivedAt ? (
            <p className="text-muted text-xs">
              Acknowledged <RelayTime at={item.receivedAt} date={date} />
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4">
        {item.canCheck ? (
          <AnalyticsLink
            className={link}
            to={`${relayReportUrl({ ...data, attempt: item.id })}#sighting-${item.id}`}
            aria-label={`${checked ? "Public sighting result" : "Check public sighting"} for ${title}`}
          >
            {checked ? "Public sighting result" : "Check public sighting"}
          </AnalyticsLink>
        ) : null}
        {!item.canCheck ? (
          <p className="text-muted self-center text-xs">
            NostrMash index status is unconfirmed for this event.
          </p>
        ) : null}
        {item.canCheck && (item.kind === 1 || item.kind === 30023) ? (
          <AnalyticsLink
            className={link}
            to={`${analyticsPath}?${new URLSearchParams({ view: "content", event: item.eventId })}`}
            restoreFocusOnBack={`relay-attempt-${item.id}`}
          >
            Post history <ArrowRight size={14} aria-hidden />
          </AnalyticsLink>
        ) : null}
      </div>
      {checked ? <PublicRelaySighting result={checked} date={date} /> : null}
    </li>
  );
}

export function AnalyticsRelayReportPage({ data }: { data: RelayReportView }) {
  const date = new Intl.DateTimeFormat("en", {
    timeZone: data.timezone,
    dateStyle: "medium",
    timeStyle: "medium",
  });
  const offset = (data.page - 1) * relayReportPageSize;
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6">
      <AnalyticsLink
        className={link}
        to={`${analyticsPath}?${new URLSearchParams({ view: "publishing", from: data.from, to: data.to })}#publishing-relays`}
      >
        <ArrowLeft size={16} aria-hidden /> Publishing
      </AnalyticsLink>
      <PageHeader title="Relay report" />
      <p className="text-muted text-sm wrap-anywhere">
        {data.label} · {data.timezone}
      </p>
      <Form
        method="get"
        action={analyticsPath}
        className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        key={`${data.from}/${data.to}`}
      >
        <input type="hidden" name="view" value="relay-report" />
        <input type="hidden" name="relay" value={data.relay} />
        <input type="hidden" name="relayOutcome" value={data.outcome ?? ""} />
        <AnalyticsPeriodField />
        <label className="min-w-0 text-sm">
          From
          <input
            className={input}
            name="from"
            type="date"
            defaultValue={data.from}
            required
          />
        </label>
        <label className="min-w-0 text-sm">
          Through
          <input
            className={input}
            name="to"
            type="date"
            defaultValue={data.to}
            required
          />
        </label>
        <Button type="submit" className="min-h-11">
          Apply dates
        </Button>
      </Form>
      {data.dateError ? (
        <p className="text-muted text-sm" role="status">
          {data.dateError} Showing the last completed week.
        </p>
      ) : null}
      <RelayReportSummary data={data} />
      <section aria-labelledby="relay-attempts" className="space-y-3">
        <h2 className="text-h3" id="relay-attempts">
          SmartFlow attempt records
        </h2>
        {data.items.length ? (
          <ul className="border-border bg-surface divide-border divide-y rounded-xl border">
            {data.items.map((item) => (
              <RelayAttempt key={item.id} item={item} data={data} date={date} />
            ))}
          </ul>
        ) : (
          <p className="text-muted text-sm">
            No attempt records match these filters on this page.
          </p>
        )}
        <nav
          className="flex flex-wrap items-center gap-x-4"
          aria-label="Relay attempt pages"
        >
          {data.items.length ? (
            <p className="text-muted text-sm">
              {count.format(offset + 1)}–
              {count.format(offset + data.items.length)} of{" "}
              {count.format(data.matches)}
            </p>
          ) : null}
          {data.page > 1 ? (
            <AnalyticsLink
              className={link}
              to={relayReportUrl({ ...data, page: data.page - 1 })}
            >
              Previous attempts
            </AnalyticsLink>
          ) : null}
          {offset + data.items.length < data.matches ? (
            <AnalyticsLink
              className={link}
              to={relayReportUrl({ ...data, page: data.page + 1 })}
            >
              Next attempts
            </AnalyticsLink>
          ) : null}
        </nav>
      </section>
    </div>
  );
}
