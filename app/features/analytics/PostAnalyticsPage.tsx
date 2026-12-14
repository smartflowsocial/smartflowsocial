import { BarChart3, Image, Play } from "lucide-react";
import { Form, Link, useSearchParams } from "react-router";

import { PageHeader } from "~/components/layout/PageHeader";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import MediaThumbnail from "~/components/ui/MediaThumbnail";

import { metricGuideUrl } from "./AnalyticsMetricGuide";
import { AnalyticsLink, analyticsPath } from "./AnalyticsNavigation";
import { contentUrl } from "./content-catalog";
import { buildContentPreview, type ContentPreview } from "./content-preview";
import { ContentOpportunities } from "./ContentOpportunities";
import { ContentReactionBreakdown } from "./ContentReactionBreakdown";
import type {
  AnalyticsCountView,
  AnalyticsNoteView,
  PostAnalyticsPageData,
} from "./load-post-analytics.server";
import {
  type Milestone,
  type MilestoneMetric,
  milestoneMetrics,
  sameAgeComparison,
} from "./milestones";
import { latestAgeCheckpoints } from "./post-age";
import { CorrectionTime, PostAgeCurve } from "./PostAgeCurve";
import { WorkActivityHistory } from "./WorkActivityHistory";

function kindLabel(kind: number): string {
  if (kind === 1) return "Note";
  if (kind === 30023) return "Article";
  return `Kind ${kind}`;
}

function countSourceLabel(
  source: AnalyticsNoteView["countSource"]
): string | null {
  if (source === "NOSTRMASH") return "NostrMash";
  if (source === "NOSTR_CACHE") return "Nostr cache";
  return null;
}

function CollectionTime({ note }: { note: AnalyticsNoteView }) {
  const source = countSourceLabel(note.countSource);
  if (!note.checkedAt && !note.lastAttemptAt) return null;
  const recordedAt = note.status === "unavailable" ? null : note.checkedAt;
  return (
    <div className="text-muted mt-1 space-y-0.5 text-xs">
      {recordedAt ? (
        <p>
          {source ? `${source} · ` : ""}
          {note.sourceMeasuredAt
            ? "Measured"
            : note.counts
              ? "Recorded"
              : "Checked"}{" "}
          {note.sourceMeasuredAt ?? recordedAt}
        </p>
      ) : null}
      {note.lastAttemptAt && (!recordedAt || note.hasNewerAttempt) ? (
        <p>Latest attempt {note.lastAttemptAt}</p>
      ) : null}
    </div>
  );
}

function collectionStatus(status: AnalyticsNoteView["status"]): string | null {
  if (status === "not_collected") return "Not collected yet";
  if (status === "unavailable") return "Counts unavailable at last check";
  if (status === "missing") return "Not in the index";
  return null;
}

function CountGrid({
  status,
  counts,
}: {
  status: AnalyticsNoteView["status"];
  counts: AnalyticsCountView | null;
}) {
  const message = collectionStatus(status);
  if (message) return <p className="text-muted text-sm">{message}</p>;
  const value = counts ?? {
    reactions: 0,
    replies: 0,
    reposts: 0,
    zaps: 0,
    sats: 0,
  };
  const items = [
    ["Reactions", value.reactions],
    ["Replies", value.replies],
    ["Reposts", value.reposts],
    ["Zaps", value.zaps],
    ["Sats", value.sats],
  ] as const;
  return (
    <dl className="grid grid-cols-5 gap-2 text-sm">
      {items.map(([label, count]) => (
        <div key={label}>
          <dt className="text-muted text-xs">{label}</dt>
          <dd className="tabular-nums">{count}</dd>
        </div>
      ))}
    </dl>
  );
}

function LifetimeTotals({ note }: { note: AnalyticsNoteView }) {
  return (
    <section className="border-border bg-surface space-y-2 rounded-xl border p-4">
      <h3 className="text-h3">Lifetime totals</h3>
      <CountGrid status={note.status} counts={note.counts} />
      <CollectionTime note={note} />
      <AnalyticsLink
        to={`${metricGuideUrl}#lifetime`}
        className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
      >
        How lifetime metrics are counted
      </AnalyticsLink>
      {note.counts && note.hasNewerAttempt ? (
        <p className="text-muted text-sm">
          A newer check has yet to produce updated totals. These are the last
          saved totals.
        </p>
      ) : null}
    </section>
  );
}

function PreviewBody({ preview }: { preview: ContentPreview }) {
  if (preview.warning) {
    return (
      <div className="bg-surface-hover mt-2 rounded-lg px-3 py-2 text-sm wrap-anywhere">
        <p className="font-medium">Content warning</p>
        <p className="text-muted">{preview.warning}</p>
      </div>
    );
  }
  const Icon = preview.label === "Video note" ? Play : Image;
  const placeholder = (
    <div
      className="bg-surface-hover text-muted grid size-full place-items-center rounded-lg"
      aria-hidden
    >
      <Icon size={20} />
    </div>
  );
  const showTile =
    preview.thumbnail !== null ||
    preview.label === "Photo note" ||
    preview.label === "Video note";
  return (
    <div className="mt-2 flex min-w-0 items-center gap-3">
      {showTile ? (
        <div className="size-[4.5rem] shrink-0 overflow-hidden rounded-lg">
          {preview.thumbnail ? (
            <MediaThumbnail
              src={preview.thumbnail.url}
              alt={preview.thumbnail.alt}
              className="size-full object-cover"
              forceType="image"
              fallback={placeholder}
            />
          ) : (
            placeholder
          )}
        </div>
      ) : null}
      <p className="line-clamp-3 min-w-0 text-sm wrap-anywhere">
        {preview.caption ||
          (preview.label === "Note" ? "Note without text" : preview.label)}
      </p>
    </div>
  );
}

function NotePreview({
  id,
  kind,
  excerpt,
  previews,
}: {
  id: string;
  kind: number;
  excerpt: string;
  previews: PostAnalyticsPageData["previews"];
}) {
  return (
    <PreviewBody preview={previews[id] ?? buildContentPreview(kind, excerpt)} />
  );
}

function NoteSummary({
  note,
  previews,
}: {
  note: AnalyticsNoteView;
  previews: PostAnalyticsPageData["previews"];
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted text-xs">{kindLabel(note.kind)}</span>
        {note.publishedInSmartFlow ? (
          <Badge variant="brand">SmartFlow</Badge>
        ) : null}
        {note.eventCreatedAt ? (
          <span className="text-muted text-xs">{note.eventCreatedAt}</span>
        ) : null}
      </div>
      <NotePreview
        id={note.nostrEventId}
        kind={note.kind}
        excerpt={note.contentExcerpt}
        previews={previews}
      />
      <CollectionTime note={note} />
    </>
  );
}

function CountCells({
  status,
  counts,
}: {
  status: AnalyticsNoteView["status"];
  counts: AnalyticsCountView | null;
}) {
  const message = collectionStatus(status);
  if (message) {
    return (
      <td className="text-muted px-3 py-3" colSpan={5}>
        {message}
      </td>
    );
  }
  const value = counts ?? {
    reactions: 0,
    replies: 0,
    reposts: 0,
    zaps: 0,
    sats: 0,
  };
  return (
    <>
      <td className="px-3 py-3 tabular-nums">{value.reactions}</td>
      <td className="px-3 py-3 tabular-nums">{value.replies}</td>
      <td className="px-3 py-3 tabular-nums">{value.reposts}</td>
      <td className="px-3 py-3 tabular-nums">{value.zaps}</td>
      <td className="px-3 py-3 tabular-nums">{value.sats}</td>
    </>
  );
}

function PublicBookmarks({
  bookmarks,
}: {
  bookmarks: NonNullable<PostAnalyticsPageData["history"]>["publicBookmarks"];
}) {
  if (!bookmarks) return null;
  return (
    <section className="border-border bg-surface space-y-1 rounded-xl border p-4">
      <h3 className="text-h3">Public bookmarks</h3>
      <p className="text-lg font-medium tabular-nums">
        {bookmarks.count.toLocaleString("en")}
      </p>
      <p className="text-muted text-sm">
        Distinct accounts currently saving this work in indexed public
        bookmarks. Encrypted saves and the creator’s own bookmarks are excluded.
      </p>
    </section>
  );
}

export function PostAnalyticsPage({ data }: { data: PostAnalyticsPageData }) {
  if (data.archivedWork) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6">
        <AnalyticsLink
          className="text-link focus-ring inline-flex min-h-11 w-fit items-center text-sm"
          to={contentUrl(data.filters)}
        >
          Back to Content
        </AnalyticsLink>
        <PageHeader
          variant="library"
          title="Saved post history"
          subtitle="Recorded measurements for this work"
        />
        <WorkActivityHistory
          data={data.archivedWork.data}
          eventId={data.archivedWork.eventId}
        />
      </div>
    );
  }
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6">
      <PageHeader
        variant="library"
        title="Content analytics"
        subtitle="Engagement on your public notes and articles."
      />
      {data.history ? null : (
        <nav className="flex flex-wrap gap-x-4" aria-label="Content insights">
          <AnalyticsLink
            className="text-link focus-ring inline-flex min-h-11 w-fit items-center text-sm font-medium"
            to="/dashboard/analytics?view=compare"
          >
            Compare two notes
          </AnalyticsLink>
          <AnalyticsLink
            className="text-link focus-ring inline-flex min-h-11 w-fit items-center text-sm font-medium"
            to="/dashboard/analytics?view=content-performance"
          >
            Content performance patterns
          </AnalyticsLink>
          <AnalyticsLink
            className="text-link focus-ring inline-flex min-h-11 w-fit items-center text-sm font-medium"
            to="/dashboard/analytics?view=polls"
          >
            Poll results
          </AnalyticsLink>
        </nav>
      )}

      {data.collectionActive ? (
        <p className="text-muted text-sm">
          Collection is on. The analytics sweep checks SmartFlow posts and
          discovers posts that NostrMash lists for this profile.
        </p>
      ) : (
        <p className="text-muted text-sm" data-testid="collection-paused">
          Collection is paused. Saved history stays on this page. Checks resume
          when a paid plan is active.
        </p>
      )}

      <ContentFilters data={data} />
      {data.showIdeas ? (
        <>
          <ContentOpportunities
            items={data.archiveIdeas}
            timezone={data.timezone}
          />
          <RestingContent data={data} />
          <RecycleIdeas data={data} />
        </>
      ) : null}
      {data.selectionMissing ? (
        <p className="text-muted text-sm">
          This event is unavailable in your catalog.
        </p>
      ) : null}
      {data.history ? (
        <section
          className="flex flex-col gap-3"
          data-testid="analytics-history"
        >
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-h3">Post history</h2>
            <AnalyticsLink
              className="text-link text-sm"
              to={contentUrl(data.filters)}
            >
              Close
            </AnalyticsLink>
          </div>
          <NotePreview
            id={data.history.nostrEventId}
            kind={data.history.latest.kind}
            excerpt={data.history.latest.contentExcerpt}
            previews={data.previews}
          />
          <div className="flex flex-wrap items-center gap-3">
            <a
              className="text-link focus-ring text-sm"
              href={`https://nostrmash.com/notes/${data.history.nostrEventId}`}
            >
              Open in NostrMash
            </a>
            {data.history.latest.kind === 1 ? (
              <AnalyticsLink
                className="text-link focus-ring inline-flex min-h-11 items-center text-sm font-medium"
                to={`/dashboard/analytics?view=compare&left=${data.history.nostrEventId}`}
              >
                Compare with another note
              </AnalyticsLink>
            ) : null}
          </div>
          <LifetimeTotals note={data.history.latest} />
          <WorkActivityHistory
            data={data.history.workActivity}
            eventId={data.history.nostrEventId}
          />
          <PublicBookmarks bookmarks={data.history.publicBookmarks} />
          {data.collectionActive && data.history.latest.status !== "missing" ? (
            <ContentReactionBreakdown
              data={data.history.reactions}
              saved={data.history.latest.counts?.reactions ?? null}
            />
          ) : null}
          <ContentMilestones
            history={data.history}
            key={data.history.nostrEventId}
          />
          <FollowUps history={data.history} />
          <Distribution history={data.history} />
          {data.history.points.length ? (
            <div className="border-border overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[640px] text-left text-sm">
                <caption className="bg-surface px-3 py-2 text-left font-medium">
                  Lifetime counts at each check
                </caption>
                <thead className="bg-surface-hover text-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Checked</th>
                    <th className="px-3 py-2 font-medium">Reactions</th>
                    <th className="px-3 py-2 font-medium">Replies</th>
                    <th className="px-3 py-2 font-medium">Reposts</th>
                    <th className="px-3 py-2 font-medium">Zaps</th>
                    <th className="px-3 py-2 font-medium">Sats</th>
                  </tr>
                </thead>
                <tbody>
                  {data.history.points.map((point) => (
                    <tr key={point.id} className="border-border border-t">
                      <td className="px-3 py-2">
                        {point.checkedAt}
                        {point.countSource ? (
                          <span className="text-muted block text-xs">
                            {countSourceLabel(point.countSource)}
                            {point.sourceMeasuredAt
                              ? ` · Measured ${point.sourceMeasuredAt}`
                              : ""}
                          </span>
                        ) : null}
                      </td>
                      {point.missingFromIndex ? (
                        <td className="text-muted px-3 py-2" colSpan={5}>
                          Not in the index
                        </td>
                      ) : (
                        <>
                          <td className="px-3 py-2 tabular-nums">
                            {point.reactions}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {point.replies}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {point.reposts}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {point.zaps}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {point.sats}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}
      {!data.history ? (
        data.notes.length === 0 ? (
          <EmptyState
            icon={<BarChart3 />}
            title={
              data.collectionActive
                ? "Nothing indexed yet"
                : "No saved analytics"
            }
            description={
              data.collectionActive
                ? data.indexUnavailable
                  ? "NostrMash did not answer, so this profile was not indexed. Open the page again once it is back."
                  : data.notesIndexChecked
                    ? "NostrMash has no notes or articles listed for this profile."
                    : "The next check will list notes and articles NostrMash still has for this profile."
                : "A paid plan collects this history. This account has no saved checks."
            }
          />
        ) : (
          <>
            <div className="flex flex-col gap-3 md:hidden">
              {data.notes.map((note) => (
                <article
                  key={note.nostrEventId}
                  className="border-border flex flex-col gap-3 rounded-lg border p-3"
                  data-testid={`analytics-note-${note.status}`}
                >
                  <NoteSummary note={note} previews={data.previews} />
                  <CountGrid status={note.status} counts={note.counts} />
                  <AnalyticsLink
                    className="text-link focus-ring inline-flex min-h-11 w-fit items-center text-sm"
                    to={contentUrl(data.filters, { event: note.nostrEventId })}
                    prefetch="intent"
                    restoreFocusOnBack={note.nostrEventId}
                  >
                    History
                  </AnalyticsLink>
                </article>
              ))}
            </div>
            <div className="border-border hidden overflow-x-auto rounded-lg border md:block">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-surface-hover text-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Post</th>
                    <th className="px-3 py-2 font-medium">Reactions</th>
                    <th className="px-3 py-2 font-medium">Replies</th>
                    <th className="px-3 py-2 font-medium">Reposts</th>
                    <th className="px-3 py-2 font-medium">Zaps</th>
                    <th className="px-3 py-2 font-medium">Sats</th>
                  </tr>
                </thead>
                <tbody>
                  {data.notes.map((note) => (
                    <tr
                      key={note.nostrEventId}
                      className="border-border border-t align-top"
                      data-testid={`analytics-note-${note.status}`}
                    >
                      <td className="px-3 py-3">
                        <NoteSummary note={note} previews={data.previews} />
                        <AnalyticsLink
                          className="text-link focus-ring mt-1 inline-flex min-h-11 items-center text-xs"
                          to={contentUrl(data.filters, {
                            event: note.nostrEventId,
                          })}
                          prefetch="intent"
                          restoreFocusOnBack={note.nostrEventId}
                        >
                          History
                        </AnalyticsLink>
                      </td>
                      <CountCells status={note.status} counts={note.counts} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )
      ) : null}

      {!data.history ? <ContentPagination data={data} /> : null}
    </div>
  );
}

const filterInput =
  "border-border bg-surface focus-ring min-h-11 w-full rounded-lg border px-3 text-sm";

function ContentFilters({ data }: { data: PostAnalyticsPageData }) {
  const { filters } = data;
  return (
    <div className="space-y-3">
      <Form
        method="get"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]"
        key={JSON.stringify(filters)}
      >
        <input type="hidden" name="view" value="content" />
        <label className="text-sm">
          Search previews
          <input
            type="search"
            className={filterInput}
            name="q"
            maxLength={100}
            defaultValue={filters.query}
          />
        </label>
        <label className="text-sm">
          Format
          <select
            className={filterInput}
            name="format"
            defaultValue={filters.format}
          >
            <option value="">All formats</option>
            <option value="note">Notes</option>
            <option value="article">Articles</option>
          </select>
        </label>
        <label className="text-sm">
          Queue
          <select
            className={filterInput}
            name="queue"
            defaultValue={filters.queue}
          >
            <option value="">All queues</option>
            {data.queues.map((queue) => (
              <option key={queue.id} value={queue.id}>
                {queue.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Sort
          <select
            className={filterInput}
            name="sort"
            defaultValue={filters.sort}
          >
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="replies">Replies</option>
            <option value="reactions">Reactions</option>
            <option value="reposts">Reposts</option>
            <option value="sats">Sats</option>
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3 sm:col-span-2 lg:col-start-1 lg:row-start-2">
          <label className="min-w-0 text-sm">
            Published from
            <input
              type="date"
              name="from"
              className={filterInput}
              defaultValue={filters.from}
            />
          </label>
          <label className="min-w-0 text-sm">
            Published through
            <input
              type="date"
              name="to"
              className={filterInput}
              defaultValue={filters.to}
            />
          </label>
        </div>
        <Button type="submit" className="min-h-11 self-end">
          Apply filters
        </Button>
      </Form>
      {data.dateError ? (
        <p role="alert" className="text-sm">
          {data.dateError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-4">
        {filters.from || filters.to ? (
          <Link
            className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
            to={contentUrl({ ...filters, from: "", to: "", page: 1 })}
          >
            View all dates
          </Link>
        ) : null}
        <a
          className="text-link focus-ring text-sm"
          href={contentUrl(filters, { export: true })}
        >
          Export filtered content
        </a>
        <AnalyticsLink
          className="text-link focus-ring text-sm"
          to="/dashboard/analytics?view=recycle"
        >
          Find posts to revisit
        </AnalyticsLink>
      </div>
    </div>
  );
}

function ContentPagination({ data }: { data: PostAnalyticsPageData }) {
  if (data.filters.page === 1 && !data.hasMore) return null;
  return (
    <nav className="flex items-center gap-4 text-sm" aria-label="Content pages">
      {data.filters.page > 1 ? (
        <AnalyticsLink
          className="text-link focus-ring"
          to={contentUrl(data.filters, { page: data.filters.page - 1 })}
        >
          Previous page
        </AnalyticsLink>
      ) : null}
      <span>Page {data.filters.page}</span>
      {data.hasMore ? (
        <AnalyticsLink
          className="text-link focus-ring"
          to={contentUrl(data.filters, { page: data.filters.page + 1 })}
        >
          Next page
        </AnalyticsLink>
      ) : null}
    </nav>
  );
}

function RestingContent({ data }: { data: PostAnalyticsPageData }) {
  if (!data.resting.length) return null;
  const date = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: data.timezone,
  });
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  return (
    <section
      className="border-border bg-surface space-y-3 rounded-xl border p-4"
      aria-labelledby="analytics-rest-content"
    >
      <h2 className="text-h3" id="analytics-rest-content">
        Rest this content
      </h2>
      <p className="text-text-secondary text-sm">
        These posts received fewer first-day reposts in two successive reuses.
        The latest reuse also fell below the lower quartile for similar posts.
      </p>
      <ul className="grid gap-3 md:grid-cols-2">
        {data.resting.map((work) => (
          <li
            key={work.events[0]}
            className="border-border rounded-lg border p-3"
          >
            <ol className="space-y-1">
              {work.editions.map((edition) => (
                <li
                  key={edition.event}
                  className="flex flex-wrap items-center justify-between gap-x-2"
                >
                  <AnalyticsLink
                    className="text-link focus-ring inline-flex min-h-11 items-center gap-1 text-sm font-medium"
                    to={`${contentUrl(data.filters, { event: edition.event })}&compareMetric=reposts&compareAge=24`}
                    restoreFocusOnBack={`reuse-edition-${edition.event}`}
                  >
                    {date.format(Date.parse(edition.date))}
                  </AnalyticsLink>
                  <span className="text-sm tabular-nums">
                    {number.format(edition.reposts)}{" "}
                    {edition.reposts === 1 ? "repost" : "reposts"}
                  </span>
                </li>
              ))}
            </ol>
            <p className="text-text-secondary mt-2 text-sm">
              Lower quartile {number.format(work.lower)} reposts across{" "}
              {number.format(work.peers)} covered same-format posts.
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RecycleIdeas({ data }: { data: PostAnalyticsPageData }) {
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section className="border-border bg-surface min-w-0 space-y-3 rounded-xl border p-4">
        <h2 className="text-h3">Posts to revisit</h2>
        <p className="text-muted text-sm">
          NostrMash ranks these older notes using indexed engagement in the last
          30 days.
        </p>
        {data.ideas === null ? (
          <p className="text-sm">Candidate data is unavailable.</p>
        ) : data.ideas.length === 0 ? (
          <p className="text-sm">No candidates matched the current window.</p>
        ) : (
          <ul className="divide-border divide-y">
            {data.ideas.map((idea) => (
              <li className="space-y-1 py-3" key={idea.event_id}>
                <AnalyticsLink
                  className="text-link focus-ring flex min-h-11 items-center gap-3 text-sm"
                  to={contentUrl(data.filters, { event: idea.event_id })}
                >
                  {idea.preview.thumbnail ? (
                    <img
                      className="size-11 shrink-0 rounded-md object-cover"
                      loading="lazy"
                      src={idea.preview.thumbnail.url}
                      alt={idea.preview.thumbnail.alt}
                    />
                  ) : null}
                  <span className="line-clamp-2 wrap-anywhere">
                    {idea.preview.warning
                      ? "Content warning"
                      : idea.preview.caption || idea.preview.label}
                  </span>
                </AnalyticsLink>
                <p className="text-muted text-xs tabular-nums">
                  {number.format(idea.ageDays)} days old · Engagement percentile{" "}
                  {number.format(idea.performance_percentile)}
                </p>
                <p className="text-muted text-xs tabular-nums">
                  {number.format(idea.reply_count)} replies ·{" "}
                  {number.format(Math.floor(idea.zap_msats / 1000))} sats
                </p>
                {idea.lastReusedAt ? (
                  <p className="text-muted text-xs">
                    Last republished in SmartFlow on{" "}
                    <time dateTime={idea.lastReusedAt}>
                      {idea.lastReusedAt.slice(0, 10)} UTC
                    </time>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <AnalyticsLink
          className="text-link focus-ring inline-flex min-h-11 items-center text-sm"
          to="/dashboard/recyclables"
        >
          Open your recycling queue
        </AnalyticsLink>
      </section>
      <section className="border-border bg-surface min-w-0 space-y-3 self-start rounded-xl border p-4">
        <h2 className="text-h3">Rising topics you’ve used</h2>
        <p className="text-muted text-sm">
          NostrMash tracks seven-day hashtag momentum. Each topic includes a
          dated count of public accounts.
        </p>
        {data.risingTopics === null ? (
          <p className="text-sm">Topic activity is unavailable.</p>
        ) : data.risingTopics.length ? (
          <ul className="divide-border divide-y">
            {data.risingTopics.map(({ hashtag, day, authors }) => (
              <li className="py-2" key={hashtag}>
                <AnalyticsLink
                  className="text-link focus-ring inline-flex min-h-11 items-center text-sm wrap-anywhere"
                  to={`/dashboard/analytics?${new URLSearchParams({ view: "patterns", topic: hashtag, window: "30d" })}`}
                >
                  #{hashtag}
                </AnalyticsLink>
                <p className="text-muted text-xs">
                  {number.format(authors)} distinct posting accounts on{" "}
                  <time dateTime={day}>{day} UTC</time>
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">
            No emerging hashtag matched your recent topics.
          </p>
        )}
      </section>
    </div>
  );
}

function Distribution({
  history,
}: {
  history: NonNullable<PostAnalyticsPageData["history"]>;
}) {
  const {
    distribution: data,
    firstIndexedAt,
    firstCanonicalSnapshotAt,
  } = history;
  return (
    <section
      className="border-border space-y-3 rounded-lg border p-4"
      aria-label="Relay distribution"
    >
      <h3 className="font-medium">Relay distribution</h3>
      {firstIndexedAt && firstCanonicalSnapshotAt ? (
        <dl className="bg-surface-hover grid gap-2 rounded-lg p-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted">First indexed by NostrMash</dt>
            <dd className="tabular-nums">{firstIndexedAt}</dd>
          </div>
          <div>
            <dt className="text-muted">First counts saved by SmartFlow</dt>
            <dd className="tabular-nums">{firstCanonicalSnapshotAt}</dd>
          </div>
        </dl>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <RelayEvidence
          title="Latest SFS publish responses"
          empty="No saved publish responses for this event."
          rows={data.sends}
        />
        <RelayEvidence
          title="Public sightings from NostrMash"
          empty={
            data.sightings
              ? "No indexed relay sightings."
              : "Relay sightings are unavailable."
          }
          rows={data.sightings ?? []}
        />
      </div>
    </section>
  );
}

function RelayEvidence({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: Array<{ url: string; at: string; status?: string }>;
}) {
  const labels: Record<string, string> = {
    ACCEPTED: "Accepted",
    FAILED: "Failed",
    PENDING: "No response recorded",
    TIMEOUT: "Timed out",
  };
  return (
    <div className="min-w-0">
      <h4 className="text-sm font-medium">{title}</h4>
      {rows.length ? (
        <ul className="divide-border divide-y text-sm">
          {rows.map((row) => (
            <li key={`${row.url}:${row.at}`} className="py-2">
              <p className="wrap-anywhere">{row.url}</p>
              <p className="text-muted text-xs">
                {row.status ? `${labels[row.status] ?? row.status} · ` : ""}
                <time dateTime={row.at}>
                  {new Date(row.at)
                    .toISOString()
                    .slice(0, 16)
                    .replace("T", " ")}{" "}
                  UTC
                </time>
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted mt-2 text-sm">{empty}</p>
      )}
    </div>
  );
}

function ComparisonLinks({
  history,
  checkpoints,
  hours,
  metric,
  allFormats,
}: {
  history: NonNullable<PostAnalyticsPageData["history"]>;
  checkpoints: Milestone[];
  hours: Milestone["hours"];
  metric: MilestoneMetric;
  allFormats: boolean;
}) {
  if (history.latest.kind === 30023) return null;
  const hasPublicComparison =
    Boolean(history.postAge?.series) ||
    checkpoints.some((row) => row.id === history.nostrEventId);
  if (!hasPublicComparison && !history.canCompareQueue) return null;

  const cohortLink = (format: string) =>
    `${analyticsPath}?${new URLSearchParams({
      view: "cohort",
      event: history.nostrEventId,
      hours: String(hours),
      metric,
      format,
    })}`;
  const linkClass =
    "text-link focus-ring inline-flex min-h-11 items-center gap-2 text-sm";
  return (
    <div className="flex flex-wrap gap-x-5">
      {hasPublicComparison ? (
        <AnalyticsLink
          className={linkClass}
          to={cohortLink(allFormats ? "all" : "same")}
        >
          Inspect comparable notes
        </AnalyticsLink>
      ) : null}
      {history.canCompareQueue ? (
        <AnalyticsLink
          className={linkClass}
          restoreFocusOnBack="post-history-queue-cohort"
          to={cohortLink("queue")}
        >
          Compare with the same SmartFlow queue
        </AnalyticsLink>
      ) : null}
    </div>
  );
}

function ContentMilestones({
  history,
}: {
  history: NonNullable<PostAnalyticsPageData["history"]>;
}) {
  const [params] = useSearchParams();
  const article = history.latest.kind === 30023;
  const requestedAge = params.get("compareAge");
  const hours = requestedAge === "1" ? 1 : requestedAge === "168" ? 168 : 24;
  const metric =
    milestoneMetrics.find((name) => name === params.get("compareMetric")) ??
    "replies";
  const allFormats = params.get("compareFormat") === "all";
  const range = params.get("ageRange");
  const horizon = range === "48" ? 48 : range === "720" ? 720 : null;
  const preserved = [...new Set(params.keys())].filter(
    (name) => !["compareAge", "compareMetric", "compareFormat"].includes(name)
  );
  const checkpoints = latestAgeCheckpoints(
    history.milestones,
    history.postAge?.series
  );
  const view = sameAgeComparison(
    checkpoints,
    history.nostrEventId,
    hours,
    metric,
    allFormats
  );
  const measure = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 2,
  });
  const max = Math.max(1, view?.subject[metric] ?? 0, view?.upper ?? 0);
  return (
    <section className="border-border bg-surface space-y-3 rounded-xl border p-4">
      <h3 className="text-h3">
        {article
          ? "Article revision performance"
          : "Performance at the same age"}
      </h3>
      {article ? (
        <p className="text-muted text-sm">
          Counts are for this exact article revision. Account Support includes
          zaps sent to the article’s address.
        </p>
      ) : null}
      <Form
        method="get"
        className={`grid items-end gap-3 sm:grid-cols-2 ${article ? "lg:grid-cols-[1fr_1fr_auto]" : "lg:grid-cols-[1fr_1fr_1fr_auto]"}`}
        key={`${hours}/${metric}/${allFormats}`}
      >
        {preserved.map((name) => (
          <input
            type="hidden"
            key={name}
            name={name}
            value={params.get(name) ?? ""}
          />
        ))}
        <label className="text-sm">
          {article ? "Checkpoint" : "Comparison age"}
          <select
            className={filterInput}
            name="compareAge"
            defaultValue={hours}
          >
            <option value={1}>First hour</option>
            <option value={24}>First day</option>
            <option value={168}>First week</option>
          </select>
        </label>
        <label className="text-sm">
          Metric
          <select
            className={filterInput}
            name="compareMetric"
            defaultValue={metric}
          >
            {milestoneMetrics.map((name) => (
              <option key={name} value={name}>
                {name[0]?.toUpperCase()}
                {name.slice(1)}
              </option>
            ))}
          </select>
        </label>
        {!article ? (
          <label className="text-sm">
            Compare with
            <select
              className={filterInput}
              name="compareFormat"
              defaultValue={allFormats ? "all" : "same"}
            >
              <option value="same">Same format</option>
              <option value="all">All original notes</option>
            </select>
          </label>
        ) : null}
        <Button type="submit" variant="outline" className="min-h-11">
          {article ? "Update measurement" : "Update comparison"}
        </Button>
      </Form>
      <ComparisonLinks
        history={history}
        checkpoints={checkpoints}
        hours={hours}
        metric={metric}
        allFormats={allFormats}
      />
      <PostAgeCurve
        curve={history.postAge}
        checkpoints={checkpoints.filter(
          (row) => row.id === history.nostrEventId
        )}
        metric={metric}
        requestedHorizon={horizon}
        rangeLink={(age) => {
          const next = new URLSearchParams(params);
          next.set("ageRange", String(age));
          return `?${next}#post-age-curve`;
        }}
      />
      {view ? (
        <div className="space-y-3" aria-live="polite">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="text-muted text-sm">
                {article ? "This article revision" : "This note"}
              </p>
              <p className="text-h2 tabular-nums">
                {measure.format(view.subject[metric])} {metric}
              </p>
              <CorrectionTime
                at={view.subject.corrected_at}
                label="Checkpoint"
              />
            </div>
            {view.typical === null ? null : (
              <div>
                <p className="text-muted text-sm">
                  Median across {view.peers.length} earlier notes
                </p>
                <p className="text-h2 tabular-nums">
                  {measure.format(view.typical)} {metric}
                </p>
                <p className="text-muted text-xs">
                  Middle half: {measure.format(view.lower ?? 0)}–
                  {measure.format(view.upper ?? 0)}
                </p>
              </div>
            )}
          </div>
          {view.typical !== null &&
          view.lower !== null &&
          view.upper !== null ? (
            <div aria-hidden className="bg-muted/15 relative h-6 rounded-full">
              <span
                className="bg-primary/20 absolute inset-y-0 rounded-full"
                style={{
                  insetInlineStart: `${(view.lower / max) * 100}%`,
                  inlineSize: `${((view.upper - view.lower) / max) * 100}%`,
                }}
              />
              <span
                className="absolute inset-y-0 -translate-x-1/2 border-s-2 border-dashed border-current"
                style={{
                  insetInlineStart: `${(view.typical / max) * 100}%`,
                }}
              />
              <span
                className="bg-primary absolute top-1/2 size-4 -translate-1/2 rounded-full"
                style={{
                  insetInlineStart: `${(view.subject[metric] / max) * 100}%`,
                }}
              />
            </div>
          ) : null}
          <p className="text-muted text-sm">
            {view.subject.covered
              ? "Indexed coverage confirmed."
              : "Indexed observations. Coverage is unconfirmed."}{" "}
            {!article && view.subject.covered && view.typical === null
              ? `Found ${view.peers.length} comparable notes. The median requires at least 10.`
              : ""}
          </p>
          {view.peers.length ? (
            <details className="space-y-2">
              <summary className="focus-ring text-sm">
                Inspect comparable notes
              </summary>
              <ul className="divide-border divide-y">
                {view.peers.map((peer) => (
                  <li
                    className="flex items-center justify-between gap-4 py-2 text-sm"
                    key={peer.id}
                  >
                    <a
                      className="text-link focus-ring"
                      href={`https://nostrmash.com/notes/${peer.id}`}
                    >
                      Note from{" "}
                      {new Date(peer.created_at * 1000)
                        .toISOString()
                        .slice(0, 10)}{" "}
                      · {peer.format}
                    </a>
                    <span className="tabular-nums">
                      {measure.format(peer[metric])}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : (
        <p className="text-muted text-sm">
          A measurement for this post age is unavailable.
        </p>
      )}
      <Form
        method="post"
        action="/dashboard/analytics"
        className="flex flex-wrap gap-2"
      >
        <input type="hidden" name="event" value={history.nostrEventId} />
        {params.has("opportunity") ? (
          <input
            type="hidden"
            name="opportunity"
            value={params.get("opportunity") ?? ""}
          />
        ) : null}
        <input type="hidden" name="hours" value={hours} />
        <input type="hidden" name="metric" value={metric} />
        <Button
          type="submit"
          name="intent"
          value="analytics-follow-up"
          variant="outline"
        >
          Draft a follow-up
        </Button>
        {history.canRecycle ? (
          <Button
            type="submit"
            name="intent"
            value="analytics-recycle"
            variant="outline"
          >
            Recycle as a draft
          </Button>
        ) : null}
      </Form>
    </section>
  );
}

function FollowUps({
  history,
}: {
  history: NonNullable<PostAnalyticsPageData["history"]>;
}) {
  if (history.followUps.length === 0) return null;
  const measure = new Intl.NumberFormat();
  const difference = new Intl.NumberFormat(undefined, {
    signDisplay: "exceptZero",
  });
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  return (
    <section className="border-border space-y-3 rounded-lg border p-4">
      <h3 className="font-medium">Linked follow-ups</h3>
      <ul className="divide-border divide-y text-sm">
        {history.followUps.map((item) => (
          <li key={item.id} className="space-y-1 py-2">
            {item.state === "PUBLISHED" && item.eventId ? (
              <AnalyticsLink
                className="text-link focus-ring"
                to={`/dashboard/analytics?view=content&event=${item.eventId}`}
              >
                Inspect published follow-up
              </AnalyticsLink>
            ) : item.state === "DRAFT" ? (
              <AnalyticsLink
                className="text-link focus-ring"
                to={`/dashboard/compose?type=post&mode=edit_draft&id=${encodeURIComponent(item.id)}`}
              >
                Open follow-up draft
              </AnalyticsLink>
            ) : (
              <p>{item.state.toLowerCase()}</p>
            )}
            <p className="text-muted">
              {item.result === null
                ? `${item.goalMetric} in the first ${item.goalHours} hours · ${item.eventId ? "measurement pending" : "selected metric"}`
                : `${measure.format(item.result)} ${item.goalMetric} in the first ${item.goalHours} hours · ${item.covered ? "covered" : "recorded"}`}
            </p>
            {item.sourceResult !== null && item.result !== null ? (
              <p className="text-muted tabular-nums">
                Original at the same age · {measure.format(item.sourceResult)}{" "}
                {item.goalMetric}
                {" · "}
                {difference.format(item.result - item.sourceResult)} change
              </p>
            ) : null}
            {item.measuredAt ? (
              <time className="text-muted text-xs" dateTime={item.measuredAt}>
                Checked {date.format(Date.parse(item.measuredAt))}
              </time>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
