import { ArrowDownRight, ArrowRight } from "lucide-react";
import { Form } from "react-router";

import { Button } from "~/components/ui/button";

import {
  AnalyticsLink,
  AnalyticsPeriodField,
  analyticsPath,
} from "./AnalyticsNavigation";
import type { PublishingAnalyticsView } from "./publishing-analytics.server";
import {
  deliveryGraceMinutes,
  deliveryOutcomes,
  deliveryPageSize,
  type DeliveryOutcome,
} from "./publishing-delivery";

const outcomes = {
  "on-time": { label: "Published on time", color: "bg-primary" },
  late: { label: "Published late", color: "bg-amber-500 dark:bg-amber-400" },
  "timing-unavailable": {
    label: "Published time unavailable",
    color: "bg-sky-600 dark:bg-sky-400",
  },
  failed: { label: "Failed", color: "bg-red-600 dark:bg-red-400" },
  overdue: { label: "Overdue", color: "bg-orange-500 dark:bg-orange-400" },
  waiting: { label: "Awaiting publication", color: "bg-slate-400" },
  held: { label: "On hold", color: "bg-violet-500 dark:bg-violet-400" },
} satisfies Record<DeliveryOutcome, { label: string; color: string }>;
const count = new Intl.NumberFormat("en");
const input =
  "border-border bg-surface focus-ring block min-h-11 w-full rounded-lg border px-3";

function deliveryDate(timezone: string) {
  return new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function sum(counts: Partial<Record<DeliveryOutcome, number>>) {
  return Object.values(counts).reduce((total, value) => total + value, 0);
}

function deliveryUrl(
  data: PublishingAnalyticsView,
  queue: string | null,
  outcome: DeliveryOutcome | null,
  page = 1
) {
  const search = new URLSearchParams({
    view: "publishing",
    from: data.from,
    to: data.to,
  });
  if (queue) search.set("deliveryQueue", queue);
  if (outcome) search.set("deliveryOutcome", outcome);
  if (page > 1) search.set("deliveryPage", String(page));
  return `${analyticsPath}?${search}#delivery-evidence`;
}

function DeliveryBar({
  counts,
}: {
  counts: Partial<Record<DeliveryOutcome, number>>;
}) {
  const total = sum(counts);
  const segments = deliveryOutcomes.filter((outcome) => counts[outcome]);
  return (
    <>
      <div
        aria-hidden="true"
        className="bg-border flex h-2.5 gap-px overflow-hidden rounded-full"
      >
        {segments.map((outcome) => (
          <div
            className={outcomes[outcome].color}
            key={outcome}
            style={{ width: `${(100 * (counts[outcome] ?? 0)) / total}%` }}
          />
        ))}
      </div>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {segments.map((outcome) => (
          <div key={outcome} className="flex items-center gap-1.5">
            <dt className="text-muted flex items-center gap-1.5">
              <span
                className={`size-2 shrink-0 rounded-full ${outcomes[outcome].color}`}
                aria-hidden="true"
              />
              {outcomes[outcome].label}
            </dt>
            <dd className="font-medium tabular-nums">
              {count.format(counts[outcome] ?? 0)}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function DeliveryItems({ data }: { data: PublishingAnalyticsView }) {
  const { delivery } = data;
  const offset = (delivery.page - 1) * deliveryPageSize;
  const date = deliveryDate(data.timezone);
  const queueAvailable =
    !delivery.queue || delivery.groups.some(({ id }) => id === delivery.queue);
  return (
    <div id="delivery-evidence" className="space-y-3">
      <h3 className="text-h3">Scheduled item evidence</h3>
      <Form
        method="get"
        action={`${analyticsPath}#delivery-evidence`}
        className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        key={`${data.from}/${data.to}/${delivery.queue ?? ""}/${delivery.outcome ?? ""}`}
      >
        <input type="hidden" name="view" value="publishing" />
        <input type="hidden" name="from" value={data.from} />
        <input type="hidden" name="to" value={data.to} />
        <AnalyticsPeriodField />
        <label className="min-w-0 text-sm">
          Queue
          <select
            className={input}
            name="deliveryQueue"
            defaultValue={delivery.queue ?? ""}
          >
            <option value="">All queues</option>
            {!queueAvailable && delivery.queue ? (
              <option value={delivery.queue}>
                Queue unavailable in these dates
              </option>
            ) : null}
            {delivery.groups.map((group) => (
              <option value={group.id} key={group.id}>
                {group.name}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-sm">
          Outcome
          <select
            className={input}
            name="deliveryOutcome"
            defaultValue={delivery.outcome ?? ""}
          >
            <option value="">All outcomes</option>
            {deliveryOutcomes.map((outcome) => (
              <option value={outcome} key={outcome}>
                {outcomes[outcome].label}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="outline" className="min-h-11">
          Filter items
        </Button>
      </Form>
      {delivery.items.length ? (
        <ul className="border-border divide-border divide-y rounded-xl border">
          {delivery.items.map((item) => {
            const name = item.name?.trim();
            const title = name?.length
              ? name
              : item.kind === "article"
                ? "Untitled article"
                : "Untitled post";
            const action =
              item.outcome === "failed"
                ? "Open editor"
                : item.href?.startsWith("/dashboard/scheduled")
                  ? "Open scheduled posts"
                  : "Open post history";
            return (
              <li
                key={`${item.kind}:${item.id}`}
                className="grid min-w-0 gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
              >
                <div className="min-w-0 space-y-1">
                  <p className="line-clamp-2 font-medium wrap-anywhere">
                    {title}
                  </p>
                  <p className="text-muted text-sm wrap-anywhere">
                    {item.queueName ?? "Without a queue"} ·{" "}
                    {outcomes[item.outcome].label}
                  </p>
                  <p className="text-muted text-xs">
                    Due{" "}
                    <time dateTime={item.scheduledAt}>
                      {date.format(new Date(item.scheduledAt))}
                    </time>
                    {item.publishedAt ? (
                      <>
                        {" "}
                        · Published{" "}
                        <time dateTime={item.publishedAt}>
                          {date.format(new Date(item.publishedAt))}
                        </time>
                      </>
                    ) : null}
                  </p>
                </div>
                {item.href ? (
                  <AnalyticsLink
                    className="text-link focus-ring inline-flex min-h-11 w-fit items-center gap-2 text-sm"
                    to={item.href}
                    restoreFocusOnBack={`delivery-item-${item.kind}-${item.id}`}
                    aria-label={`${action} for ${title}`}
                  >
                    {action} <ArrowRight size={14} aria-hidden />
                  </AnalyticsLink>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p role="status" className="text-muted text-sm">
          No items match these filters on this page.
        </p>
      )}
      <nav
        aria-label="Scheduled evidence pages"
        className="flex flex-wrap items-center gap-x-4"
      >
        {delivery.items.length ? (
          <p className="text-muted text-sm">
            {count.format(offset + 1)}–
            {count.format(offset + delivery.items.length)} of{" "}
            {count.format(delivery.matches)}
          </p>
        ) : null}
        {delivery.page > 1 ? (
          <AnalyticsLink
            className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
            to={deliveryUrl(
              data,
              delivery.queue,
              delivery.outcome,
              delivery.page - 1
            )}
          >
            Previous items
          </AnalyticsLink>
        ) : null}
        {offset + delivery.items.length < delivery.matches ? (
          <AnalyticsLink
            className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
            to={deliveryUrl(
              data,
              delivery.queue,
              delivery.outcome,
              delivery.page + 1
            )}
          >
            Next items
          </AnalyticsLink>
        ) : null}
      </nav>
    </div>
  );
}

export function PublishingDelivery({
  data,
}: {
  data: PublishingAnalyticsView;
}) {
  const { delivery } = data;
  const total = sum(delivery.totals);
  return (
    <section
      className="border-border bg-surface space-y-5 rounded-xl border p-4 sm:p-5"
      aria-labelledby="queue-delivery-heading"
    >
      <div className="space-y-1">
        <h2 className="text-h3" id="queue-delivery-heading">
          Queue reliability
        </h2>
        <p className="text-muted text-sm">
          Follows the items due in these dates. An item is on time if it
          publishes no more than {deliveryGraceMinutes} minutes after its saved
          slot.
        </p>
      </div>
      {total ? (
        <>
          <div className="bg-surface-hover space-y-3 rounded-lg p-4">
            <p className="text-h2 tabular-nums">{count.format(total)} due</p>
            <DeliveryBar counts={delivery.totals} />
          </div>
          {delivery.groups.length > 1 ? (
            <ul className="border-border divide-border divide-y rounded-lg border">
              {delivery.groups.map((group) => (
                <li key={group.id} className="min-w-0 space-y-2 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-x-3">
                    <h3 className="min-w-0 font-medium wrap-anywhere">
                      {group.name}{" "}
                      <span className="text-muted text-sm tabular-nums">
                        · {count.format(sum(group.counts))} due
                      </span>
                    </h3>
                    <AnalyticsLink
                      className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
                      to={deliveryUrl(data, group.id, null)}
                      aria-label={`See scheduled items for ${group.name}`}
                      restoreFocusOnBack={`delivery-group-${group.id}`}
                    >
                      See items <ArrowDownRight size={14} aria-hidden />
                    </AnalyticsLink>
                  </div>
                  <DeliveryBar counts={group.counts} />
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-muted text-xs">
            Checked{" "}
            <time dateTime={delivery.checkedAt}>
              {deliveryDate(data.timezone).format(new Date(delivery.checkedAt))}
            </time>
            . Rescheduling or removing items can change earlier totals.
          </p>
          <DeliveryItems data={data} />
        </>
      ) : (
        <p className="text-muted text-sm">
          No saved slots became due in these dates.
        </p>
      )}
    </section>
  );
}
