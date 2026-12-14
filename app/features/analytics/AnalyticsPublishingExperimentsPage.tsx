import { ArrowLeft, ArrowRight } from "lucide-react";
import { Form } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";

import { AnalyticsLink, analyticsPath } from "./AnalyticsNavigation";
import type { PublishingExperimentsView } from "./data/publishing-experiments.server";
import {
  experimentFormats,
  experimentHours,
  experimentMetrics,
  type ExperimentStatistics,
} from "./publishing-experiments";

const experimentsUrl = `${analyticsPath}?view=experiments`;
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const fieldClass =
  "border-border bg-surface focus-ring block min-h-11 w-full rounded-lg border px-3";
const labels = {
  interactions: "Interactions",
  replies: "Direct replies",
  reposts: "Native reposts",
  sats: "Sats received",
};

function slotLabel(hour: number) {
  return `${String(hour).padStart(2, "0")}:00–${String(hour + 6).padStart(2, "0")}:00`;
}

function Results({
  title,
  stats,
}: {
  title: string;
  stats: ExperimentStatistics;
}) {
  return (
    <div className="border-border bg-surface space-y-2 rounded-xl border p-4">
      <h3 className="text-h3">{title}</h3>
      <p className="text-text-secondary text-sm">
        {number.format(stats.measured)} of {number.format(stats.eligible)} with
        covered first-day results
      </p>
      <p className="text-text-secondary text-sm">
        Original notes in weeks one and two · {stats.cadence.join(" and ")}
      </p>
      {stats.median === null ? (
        <p className="text-text-secondary text-sm">No comparable median yet.</p>
      ) : (
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-text-secondary">Median per note</dt>
            <dd className="text-h2 tabular-nums">
              {number.format(stats.median)}
            </dd>
          </div>
          {stats.lower !== null && stats.upper !== null ? (
            <div>
              <dt className="text-text-secondary">Middle half of results</dt>
              <dd className="tabular-nums">
                {number.format(stats.lower)}–{number.format(stats.upper)}
              </dd>
            </div>
          ) : null}
          {stats.withoutLargest !== null ? (
            <div className="col-span-2">
              <dt className="text-text-secondary">
                Median with the largest result removed
              </dt>
              <dd className="tabular-nums">
                {number.format(stats.withoutLargest)}
              </dd>
            </div>
          ) : null}
        </dl>
      )}
    </div>
  );
}

function ExperimentScope({ data }: { data: PublishingExperimentsView }) {
  const { mode, input, queues } = data;
  const firstQueue = queues[0];
  return (
    <section
      className="border-border space-y-4 rounded-xl border p-4"
      aria-labelledby="experiment-plan"
    >
      <h2 id="experiment-plan" className="text-h3">
        Plan one change
      </h2>
      <nav className="flex flex-wrap gap-2" aria-label="Experiment type">
        {(
          [
            ["timing", "Change time of day"],
            ["frequency", "Change frequency"],
          ] as const
        ).map(([value, name]) => (
          <AnalyticsLink
            key={value}
            to={`${experimentsUrl}&mode=${value}`}
            className="border-border focus-ring aria-[current=page]:bg-brand/10 inline-flex min-h-11 items-center rounded-lg border px-3 text-sm"
            aria-current={mode === value ? "page" : undefined}
          >
            {name}
          </AnalyticsLink>
        ))}
      </nav>
      {firstQueue ? (
        <Form
          method="get"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          key={mode}
        >
          <input type="hidden" name="view" value="experiments" />
          <input type="hidden" name="mode" value={mode} />
          <label className="text-sm">
            Queue
            <select
              className={fieldClass}
              name="queue"
              defaultValue={input?.queue ?? firstQueue.id}
            >
              {queues.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Original note format
            <select
              className={`${fieldClass} capitalize`}
              name="format"
              defaultValue={input?.format ?? "text"}
            >
              {experimentFormats.map((format) => (
                <option key={format} value={format}>
                  {format}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            First-day metric
            <select
              className={fieldClass}
              name="metric"
              defaultValue={input?.metric ?? "interactions"}
            >
              {experimentMetrics.map((metric) => (
                <option key={metric} value={metric}>
                  {labels[metric]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            {mode === "timing" ? "Usual local time" : "Keep this local time"}
            <select
              className={fieldClass}
              name="slot"
              defaultValue={input?.slot ?? 6}
            >
              {experimentHours.map((hour) => (
                <option key={hour} value={hour}>
                  {slotLabel(hour)}
                </option>
              ))}
            </select>
          </label>
          {mode === "timing" ? (
            <label className="text-sm">
              Test local time
              <select
                className={fieldClass}
                name="target"
                defaultValue={input?.target ?? 12}
              >
                {experimentHours.map((hour) => (
                  <option key={hour} value={hour}>
                    {slotLabel(hour)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="text-sm">
              Target original notes per week
              <input
                className={fieldClass}
                type="number"
                min="1"
                max="99"
                name="target"
                defaultValue={input?.target ?? 10}
                required
              />
            </label>
          )}
          <Button
            type="submit"
            className="min-h-11 self-end justify-self-start"
          >
            Preview baseline
          </Button>
        </Form>
      ) : (
        <p className="text-text-secondary text-sm">
          An active queue is needed to start a publishing experiment.
        </p>
      )}
    </section>
  );
}

export function AnalyticsPublishingExperimentsPage({
  data,
  status,
}: {
  data: PublishingExperimentsView;
  status?: string;
}) {
  const { baseline, dates, input, saved } = data;
  const timezone = saved?.timezone ?? data.timezone;
  const date = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: timezone,
  });
  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-5 px-4 py-6">
      <AnalyticsLink
        to={`${analyticsPath}?view=publishing`}
        className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} aria-hidden /> Publishing
      </AnalyticsLink>
      <PageHeader
        title="Publishing experiments"
        subtitle={`Compare covered first-day results in one queue · ${timezone}`}
      />
      {status ? (
        <p role="status" className="text-text-secondary text-sm">
          {status}
        </p>
      ) : null}
      {saved ? (
        <section aria-labelledby="saved-experiment" className="space-y-4">
          <h2 className="text-h2 wrap-anywhere" id="saved-experiment">
            {saved.queueName} ·{" "}
            {saved.mode === "timing" ? "Timing" : "Frequency"}
          </h2>
          <p className="text-text-secondary text-sm">
            {saved.input.format} notes · {labels[saved.input.metric]} per note
            in the first 24 hours ·{" "}
            {saved.input.mode === "timing"
              ? `move from ${slotLabel(saved.input.slot)} to ${slotLabel(saved.input.target)}`
              : `${saved.baseline.cadence[0]} to ${saved.input.target} notes per week at ${slotLabel(saved.input.slot)}`}
          </p>
          <p className="text-text-secondary text-sm">
            Publishing window{" "}
            {date.formatRange(saved.startsAt, new Date(+saved.endsAt - 1))}.
            Review {date.format(saved.reviewAt)}.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Results title="Saved baseline" stats={saved.baseline} />
            {saved.outcome ? (
              <Results title="Test results" stats={saved.outcome} />
            ) : null}
          </div>
          {saved.cancelledAt ? (
            <p className="text-text-secondary text-sm">
              Cancelled {date.format(saved.cancelledAt)}.
            </p>
          ) : saved.finished ? (
            <p className="text-text-secondary text-sm">
              {saved.issue ??
                "Both periods met the test conditions. The comparison describes the recorded periods and can also reflect changes in content or audience."}
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <AnalyticsLink
                to="/dashboard"
                className="text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm font-medium"
              >
                Open queue settings on Dashboard{" "}
                <ArrowRight size={16} aria-hidden />
              </AnalyticsLink>
              <Form method="post" action={experimentsUrl}>
                <input type="hidden" name="id" value={saved.id} />
                <Button
                  type="submit"
                  variant="outline"
                  name="intent"
                  value="cancel-experiment"
                >
                  Cancel experiment
                </Button>
              </Form>
            </div>
          )}
          <AnalyticsLink
            to={experimentsUrl}
            className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
          >
            Plan another experiment
          </AnalyticsLink>
        </section>
      ) : (
        <>
          <p className="text-text-secondary text-sm">
            Compare two weeks of original notes with two later weeks from the
            same queue and format. The sample uses the queue recorded at
            publication. The experiment records your plan. Make any schedule
            changes from your queue settings.
          </p>
          <ExperimentScope data={data} />
          {baseline && input ? (
            <section aria-labelledby="experiment-preview" className="space-y-3">
              <h2 id="experiment-preview" className="text-h3">
                Baseline and review date
              </h2>
              <p className="text-text-secondary text-sm">
                {labels[input.metric]} per note · Baseline{" "}
                {date.formatRange(
                  dates.baselineStart,
                  new Date(+dates.baselineEnd - 1)
                )}{" "}
                · Review {date.format(dates.reviewAt)}
              </p>
              <Results title="Baseline" stats={baseline} />
              {!data.issue && !data.busy ? (
                <Form method="post" action={experimentsUrl}>
                  {Object.entries(input).map(([name, value]) => (
                    <input type="hidden" name={name} value={value} key={name} />
                  ))}
                  <input
                    type="hidden"
                    name="startsAt"
                    value={dates.startsAt.toISOString()}
                  />
                  <input
                    type="hidden"
                    name="baseline"
                    value={JSON.stringify(baseline)}
                  />
                  <Button
                    type="submit"
                    name="intent"
                    value="save-experiment"
                    className="min-h-11"
                  >
                    Save experiment
                  </Button>
                </Form>
              ) : null}
            </section>
          ) : null}
          {data.issue || data.busy ? (
            <p role="status" className="text-text-secondary text-sm">
              {data.issue ??
                "Finish or cancel the current experiment before saving a new one."}
            </p>
          ) : null}
        </>
      )}
      {data.recent.length ? (
        <section className="space-y-2">
          <h2 className="text-h3">Saved experiments</h2>
          <ul className="divide-border divide-y">
            {data.recent.map((plan) => (
              <li key={plan.id}>
                <AnalyticsLink
                  to={`${experimentsUrl}&experiment=${encodeURIComponent(plan.id)}`}
                  className="text-link focus-ring inline-flex min-h-11 items-center text-sm wrap-anywhere"
                >
                  {plan.queueName} ·{" "}
                  {plan.mode === "timing" ? "Timing" : "Frequency"} ·{" "}
                  {plan.cancelledAt
                    ? "Cancelled"
                    : plan.reviewAt > data.now
                      ? "In progress"
                      : "Ready to review"}
                </AnalyticsLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
