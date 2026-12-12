import { ArrowLeft, ArrowRight } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import { AnalyticsLink, AnalyticsPeriodField } from "./AnalyticsNavigation";
import type { ContentPatternsView } from "./content-patterns.server";

const count = new Intl.NumberFormat();

function TimeDistribution({
  title,
  points,
}: {
  title: string;
  points: Array<{ hour: number; count: number }> | null;
}) {
  const max = Math.max(1, ...(points ?? []).map((point) => point.count));
  return (
    <section className="border-border bg-surface min-w-0 space-y-3 rounded-xl border p-4">
      <h2 className="text-h3">{title}</h2>
      {points?.length ? (
        <>
          <div
            className="grid h-24 grid-cols-[repeat(24,minmax(0,1fr))] items-end gap-px"
            aria-hidden="true"
          >
            {points.map((point) => (
              <div
                key={point.hour}
                className="bg-chart-2 rounded-t-sm"
                style={{ height: `${(point.count / max) * 100}%` }}
              />
            ))}
          </div>
          <div
            className="text-muted flex justify-between text-xs"
            aria-hidden="true"
          >
            <span>00:00</span>
            <span>12:00</span>
            <span>23:00 UTC</span>
          </div>
          <details>
            <summary className="focus-ring text-sm">Hourly values</summary>
            <dl className="divide-border divide-y">
              {points.map((point) => (
                <div
                  className="flex justify-between gap-3 py-1 text-sm"
                  key={point.hour}
                >
                  <dt>{String(point.hour).padStart(2, "0")}:00 UTC</dt>
                  <dd>{count.format(point.count)}</dd>
                </div>
              ))}
            </dl>
          </details>
        </>
      ) : (
        <p className="text-muted text-sm">
          No timing data is available for this window.
        </p>
      )}
    </section>
  );
}

export function AnalyticsPatternsPage({ data }: { data: ContentPatternsView }) {
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <AnalyticsLink
        to="/dashboard/analytics"
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Weekly review
      </AnalyticsLink>
      <PageHeader
        title="Topics & timing"
        subtitle="Public activity indexed by NostrMash."
      />
      <AnalyticsLink
        to="/dashboard/analytics?view=engagement"
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
      >
        Engagement over time <ArrowRight size={16} aria-hidden />
      </AnalyticsLink>
      <Form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="view" value="patterns" />
        <AnalyticsPeriodField />
        <label className="text-sm">
          Window
          <select
            className="border-border bg-surface focus-ring block min-h-11 rounded-lg border px-3"
            name="window"
            defaultValue={data.window}
          >
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>
        </label>
        <label className="text-sm">
          Topic
          <input
            className="border-border bg-surface focus-ring block min-h-11 rounded-lg border px-3"
            name="topic"
            placeholder="Hashtag"
            maxLength={60}
            defaultValue={data.topic}
          />
        </label>
        <Button type="submit" className="min-h-11">
          Apply filters
        </Button>
      </Form>
      <div className="grid gap-3 md:grid-cols-2">
        <TimeDistribution
          title="When you posted notes"
          points={
            data.posted?.map((row) => ({
              hour: row.hour_of_day,
              count: row.note_count,
            })) ?? null
          }
        />
        <TimeDistribution
          title="When interactions arrived"
          points={
            data.received?.map((row) => ({
              hour: row.hour_of_day,
              count: row.engagement_received,
            })) ?? null
          }
        />
      </div>
      <nav aria-label="Your indexed topics" className="flex flex-wrap gap-2">
        {data.topics?.map((topic) => (
          <AnalyticsLink
            className="border-border focus-ring inline-flex min-h-11 items-center rounded-lg border px-3 text-sm"
            key={topic.hashtag}
            to={`/dashboard/analytics?view=patterns&window=${data.window}&topic=${encodeURIComponent(topic.hashtag)}`}
          >
            #{topic.hashtag} · {count.format(topic.usage_count)} notes
          </AnalyticsLink>
        ))}
      </nav>
      {data.topic ? (
        <section className="border-border space-y-3 rounded-xl border p-4">
          <h2 className="text-h3">#{data.topic}</h2>
          <AnalyticsLink
            to={`/dashboard/analytics?view=series&topic=${encodeURIComponent(data.topic)}`}
            className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
          >
            See participation across this series{" "}
            <ArrowRight size={16} aria-hidden />
          </AnalyticsLink>
          {data.group ? (
            <>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Notes", data.group.note_count],
                  ["Indexed replies", data.group.engagement.reply_count],
                  ["Indexed reposts", data.group.engagement.repost_count],
                  ["Indexed zaps", data.group.engagement.zap_count],
                ].map(([label, total]) => (
                  <div key={label}>
                    <dt className="text-muted text-xs">{label}</dt>
                    <dd className="text-h3 tabular-nums">
                      {count.format(Number(total))}
                    </dd>
                  </div>
                ))}
              </dl>
              <ul className="divide-border divide-y">
                {data.group.top_notes.map((note) => (
                  <li className="py-2" key={note.event_id}>
                    <a
                      href={`https://nostrmash.com/notes/${note.event_id}`}
                      className="text-link focus-ring line-clamp-2 text-sm wrap-anywhere"
                    >
                      {note.content || "Open note"}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-muted text-sm">Topic evidence is unavailable.</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
