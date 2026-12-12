import { ArrowLeft, ArrowRight, MessageCircle, Quote } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import { AnalyticsLink } from "./AnalyticsNavigation";
import type { ResurfacedConversationsView } from "./resurfaced-conversations.server";

const analytics = "/dashboard/analytics";
const field =
  "border-border bg-surface focus-ring block min-h-11 w-full min-w-0 rounded-lg border px-3 text-sm";
const numbers = new Intl.NumberFormat();

function quantity(value: number, singular: string, plural = `${singular}s`) {
  return `${numbers.format(value)} ${value === 1 ? singular : plural}`;
}

export function AnalyticsResurfacedPage({
  data,
}: {
  data: ResurfacedConversationsView;
}) {
  const { range, source } = data;
  const date = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: range.timezone,
  });
  const dateTime = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: range.timezone,
  });
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <AnalyticsLink
        to={`${analytics}?view=conversations`}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Conversations
      </AnalyticsLink>
      <PageHeader
        title="New activity on older work"
        subtitle="Find earlier notes and articles receiving new public replies or quotes."
      />
      <Form
        method="get"
        className="flex flex-wrap items-end gap-3"
        key={`${range.from}/${range.to}`}
      >
        <input type="hidden" name="view" value="resurfaced" />
        <div className="grid max-w-full min-w-0 grid-cols-2 gap-3">
          <label className="min-w-0 text-sm">
            From
            <input
              type="date"
              name="from"
              className={field}
              min={data.oldest}
              max={data.latest}
              defaultValue={range.from}
              required
            />
          </label>
          <label className="min-w-0 text-sm">
            Through
            <input
              type="date"
              name="to"
              className={field}
              min={data.oldest}
              max={data.latest}
              defaultValue={range.to}
              required
            />
          </label>
        </div>
        <Button type="submit" className="min-h-11">
          Apply dates
        </Button>
      </Form>
      <p className="text-muted text-xs">Calendar days in {range.timezone}</p>
      {range.error ? (
        <p role="status" className="text-muted text-sm">
          {range.error}
        </p>
      ) : null}
      {source?.status === "observed" ? (
        <>
          {source.works.length ? (
            <div className="grid gap-4 md:grid-cols-2">
              {source.works.map((work) => {
                const format = work.kind === 30023 ? "Article" : "Note";
                const text = work.excerpt.trim();
                const preview =
                  !text || /^https?:\/\/\S+$/.test(text) ? format : text;
                return (
                  <article
                    key={work.id}
                    className="border-border bg-surface min-w-0 space-y-3 rounded-xl border p-4 sm:p-5"
                  >
                    <p className="text-muted text-xs">
                      {format} · Published {date.format(work.at * 1000)}
                    </p>
                    <h2 className="text-h3 line-clamp-2 wrap-anywhere">
                      {preview}
                    </h2>
                    <p className="text-sm tabular-nums">
                      {[
                        work.replies
                          ? quantity(
                              work.replies,
                              "direct reply",
                              "direct replies"
                            )
                          : null,
                        work.quotes ? quantity(work.quotes, "quote") : null,
                        quantity(work.accounts, "account"),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <div className="flex flex-wrap gap-x-4">
                      <a
                        className="text-link focus-ring inline-flex min-h-11 items-center text-sm font-medium"
                        href={`https://nostrmash.com/notes/${work.id}`}
                      >
                        Open conversation
                      </a>
                      <AnalyticsLink
                        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
                        to={`${analytics}?view=content&event=${work.id}`}
                      >
                        Post history <ArrowRight size={16} aria-hidden />
                      </AnalyticsLink>
                    </div>
                    <details>
                      <summary className="focus-ring flex min-h-11 cursor-pointer items-center text-sm font-medium">
                        {work.events > work.samples.length
                          ? "See recent replies and quotes"
                          : "See replies and quotes"}
                      </summary>
                      <ul className="divide-border divide-y">
                        {work.samples.map((item) => {
                          const label =
                            item.reply && item.quote
                              ? "Reply and quote"
                              : item.quote
                                ? "Quote"
                                : "Direct reply";
                          const Icon = item.quote ? Quote : MessageCircle;
                          return (
                            <li className="py-2" key={item.id}>
                              <a
                                className="text-link focus-ring inline-flex min-h-11 flex-wrap items-center gap-x-2 text-sm"
                                href={`https://nostrmash.com/notes/${item.id}`}
                              >
                                <Icon size={14} aria-hidden /> {label}{" "}
                                <span className="text-muted text-xs">
                                  {dateTime.format(item.at * 1000)}
                                </span>
                              </a>
                              {item.excerpt ? (
                                <p className="line-clamp-2 text-sm wrap-anywhere">
                                  {item.excerpt}
                                </p>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    </details>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="border-border text-muted rounded-xl border p-4 text-sm">
              {source.scanned
                ? "NostrMash found no new replies or quotes on the earlier work it checked."
                : "NostrMash found no earlier notes or articles within the 90-day lookback."}
            </p>
          )}
          <details className="text-muted space-y-2 text-sm">
            <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center font-medium">
              How this was calculated
            </summary>
            <p>
              NostrMash checked {quantity(source.scanned, "work")} published in
              the 90 days before this period.
              {source.truncated
                ? " The check used the most recent 200."
                : ""}{" "}
              It ranks work with both replies and quotes first, then by distinct
              public accounts and most recent activity.
            </p>
            <p>
              A note can reply and quote in the same event. Each account is
              counted once per work. Counts reflect NostrMash’s index. Checked{" "}
              {dateTime.format(new Date(source.captured_at))}.
            </p>
          </details>
        </>
      ) : (
        <p
          role="status"
          className="border-border text-muted rounded-xl border p-4 text-sm"
        >
          {source?.status === "unavailable"
            ? "This period starts outside NostrMash's retained engagement history."
            : "NostrMash conversation evidence is temporarily unavailable."}
        </p>
      )}
    </div>
  );
}
