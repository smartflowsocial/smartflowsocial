# Analytics for Nostr creators

Product, design, and engineering plan · 11 December 2026

Use the [revised Analytics 2.0 implementation plan](./analytics-2-product-design-plan.md) for the
current product scope, access by plan, Overview design, finding selection and delivery sequence. It
brings engagement, Top Content, queue performance and content reuse into 2.0. This document records
the original product and measurement decisions.

The implementation is documented in the [Analytics runbook](operations/analytics-weekly.md).

## What Analytics should answer

**What changed around my Nostr account, why does it matter, and where should I spend my time?** Open
Analytics on the active creator profile. Start with a weekly review that works just as well when
someone publishes from another client, contributes mostly through replies, or has published nothing
new. A useful answer might be a returning group of participants, support sent directly to the
profile, or an older article people are discussing again.

**Example with illustrative data.** A creator takes a week off publishing. Six accounts reply to
earlier work and the creator receives 900 sats, 600 directed to their profile and 300 to a note. The
weekly review opens on that activity. The creator can read the conversations or see how much support
was directed to the profile versus specific works. Another week, a standout photo earns eight
first-day replies against a typical three. That finding opens the individual post comparison and a
follow-up draft. Each finding opens the evidence for its own question.

## Plan access and delivery

Every signed-in account can open Analytics. Ship each capability when its measurements, access
checks, and interface are ready.

| Access           | What creators get                                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Free             | Direct replies, indexed zap receipts, sats, and daily charts for the latest completed week in the creator’s timezone. Source and coverage appear on the overview.                                                                           |
| Active paid plan | The free overview metrics, personalized findings, conversation and receipt evidence, Audience participation, previous weekly reviews, and the Content ledger and post history. Include future detailed analytics in this tier as they ship. |
| Downgrade        | The weekly overview remains available. Server-side entitlement checks restrict saved evidence links, history, and Analytics actions to active paid access.                                                                                  |

Collect when someone first opens Analytics. Continue refreshing recently viewed accounts in small
background batches. A free snapshot stores only aggregate figures. A paid snapshot retains bounded
evidence and its revision. Both use the same NostrMash projection and account-week boundaries.

## Long-term Analytics history

Keep paid creators’ saved aggregate measurements for the lifetime of their SmartFlowSocial account.
Archive weekly replies, zap receipts and sats, public participation totals, dated follower counts,
fixed-age post and article checkpoints, and weekly publishing outcomes. Keep the original period or
post age, creator, source, check time, and coverage with each measurement. Keep the latest
correction time when a saved total changes. Use UTC boundaries and the original timezone for weekly
records. Older rows with unknown provenance keep that uncertainty.

Save measurements while their source evidence is available. NostrMash’s raw retention window sets
the available backfill. Saved SmartFlowSocial measurements remain usable after that window. Continue
to expire detailed weekly reply and receipt evidence after 45 days, including identifying details.
Unavailable measurements stay blank. Older weeks use their saved aggregates.

Pause paid collection on downgrade and restore access to the saved archive on re-upgrade. Owners can
download or clear their saved Analytics history from any plan. Clearing uses an explicit
confirmation, removes stored measurements and evidence for the signed-in account, and starts a new
collection window. Recovery respects that boundary. Account deletion removes the archive along with
the account.

Ship the archive in usable increments. First preserve existing weekly and audience aggregates, then
capture durable content checkpoints and publishing outcomes. Offer a paged history view and a
machine-readable export. Test restored access, expired source evidence, and writes racing a history
reset using isolated accounts.

Use the archive in paid Account trends. Show up to 52 completed local weeks and the preceding period
of the same length. Show how many weeks contributed to each subtotal. Report change only when both
periods have confirmed coverage under the same metric definition. Keep unavailable weeks visible as
gaps and link to individual weekly evidence while it remains available.

Save daily content engagement as well as weekly account totals. Keep direct replies, reactions,
reposts, note and article zap receipts, and sats at their original local-day boundaries. Record
coverage and the check and correction times. Show older daily totals in Engagement over time and
include them in the owner export. Individual contributing notes come from NostrMash while the source
evidence is available.

Show saved follower observations from Audience and History in 30-, 90-, and 365-day ranges. Display
the latest check, the measured days, and the change between the first and last observed local days.
Show gaps in collection and keep exact times available. Interpret change as a difference in
NostrMash’s indexed counts, which can reflect follow activity or changes in index visibility.

## How the overview chooses a finding

**Use the creator’s stated goal and evidence they can inspect.** The rules below are the initial
ranking policy. Version them so a past review can be reproduced. NostrMash provides public facts and
coverage. SFS stores goals and dismissals per account and chooses the headline.

1. **Fix the evidence first.** Close the week at the next local Monday midnight and store both UTC
   boundaries. Use a single revision for totals, day buckets, and details. Covered results can
   assert a known zero. Positive observations can lead when the evidence reconciles and SFS
   identifies the unconfirmed index coverage. An empty unconfirmed interval remains pending. Reject
   truncated or mismatched evidence. Check a current revision at least once per day before using it
   for a personalized lead.
2. **Generate only two kinds of candidate.** For each thread, count distinct external pubkeys and
   their public direct replies to the creator’s notes in the week. Apply the same deletion and
   moderation rules in counts and evidence. Keep one candidate per root. For support, make one
   account-week candidate from indexed, signed inbound receipts. Count an anonymous receipt once
   without inferring a supporter identity. Present total sats and receipt count with profile, work,
   and unknown target buckets. Both families can surface activity on work published in other
   clients.
3. **Apply a minimum signal.** A thread qualifies with two replying accounts. Support qualifies with
   two receipts. One reply or one receipt can qualify when the creator explicitly selected that
   family. Show smaller verified observations in the detail view. A lone large zap gets its exact
   amount there even when another finding leads.
4. **Select deterministically.** Among qualifying candidates, choose the creator’s preferred family
   first. Weekly highlights gives both families equal preference. Within that tier, sort by number
   of local days with qualifying activity (cap at three), then most recent qualifying event time,
   then stable candidate ID ascending. Active days reward sustained activity and provide a common
   unit across threads and receipts. As the recency baseline, separately compute the winner using
   recency alone. Test which choice creators actually prefer.
5. **Keep the review explainable and stable.** Store account, week, focus, winning candidate and
   runners-up, input revision, rule version, selection reason, and evidence IDs or a reproducible
   query cursor. “Why this?” can say “Conversations is your focus. Four accounts replied to this
   thread across two days.” Allow “Hide this finding” with Undo. Hide that candidate for this
   account-week and select the next eligible one. If all eligible findings were hidden, show
   “Findings hidden” with Undo and keep the weekly totals visible. A new focus reranks immediately.
   A source outage never overrides the last verified review with zeros. A correction that
   invalidates a claim replaces it and dates the correction. Reopening an unchanged review returns
   the same result.
6. **Allow a quiet week.** When both families are covered and neither qualifies, show exact weekly
   totals and “No standout this week.” If either family is incomplete and there is no eligible
   winner, show the available measurements and which check is pending. With an entirely new account,
   show the coverage start and when its first full review is due. A zero needs complete indexed
   coverage for that metric.

**Worked example.** Four accounts replied to an older photo note across two days. The account also
received 900 sats across two receipts on one day. With conversation focus, the thread leads. With
support focus, the receipts lead. With Weekly highlights, the two-day thread leads. If a third
receipt arrives late with an event time outside the week, it belongs in its own period. If the
support total inside the week fails reconciliation, the thread can lead and Support shows its last
check. Include all these cases, a dismissal, and a tie in executable ranking fixtures.

For later candidates, require the same eligibility contract, a meaningful minimum, an inspectable
action, and a held-out test before adding them to the ranking. A “returning” claim requires a
covered prior lookback. An “unusual” claim requires a declared comparison population. The first
release can surface useful facts without either inference.

## Where we are starting

- The current SFS page shows five counters and a history link per post. The supplied phone
  screenshot shows the newest publication awaiting collection and uses a Blossom URL as the main
  identifier. The history link opens a section below the list. The loader calls the collector before
  rendering, and the current list read caps results at 100. This release fixes collection and
  preserves direct links. Catalog pagination and visual post comparisons follow the weekly release.
  [Page](../app/features/analytics/PostAnalyticsPage.tsx) ·
  [Loader](../app/routes/dashboard.analytics.tsx) ·
  [Store](../app/features/analytics/data/post-analytics-store.server.ts)
- During the incident, the 10:17 UTC post showed six reactions in SFS. A subsequent NostrMash
  note-summary read returned 15 while its counts endpoint returned 16, then the summary reached 16.
  The 16:15 post had five indexed reactions when checked. Those observations demonstrate the need to
  identify the projection and time. The screenshot alone cannot identify which source produced the
  six.
- The initial tracked-post collection fix shipped. A follow-up in the SFS working tree prioritizes
  uncollected posts on dashboard reads, records attempts and source, prefers NostrMash note
  summaries, and preserves earlier good data when a fallback or miss arrives. Its database migration
  and production verification are still pending. Include this work in the first milestone. Also
  distinguish the native summary from the native counts fallback, which currently share a source
  label. [Collector](../app/features/analytics/sweep.ts) ·
  [Source selection](../app/features/analytics/post-analytics-source.server.ts)
- NostrMash has much of the public measurement layer already. Its analytics endpoints answer
  different questions and use different time windows. In particular, the current performance query
  restricts both the published notes and their received interactions to a calendar interval. Raw
  engagement retention defaults to 32 days and lifetime counters can survive that cutoff. A lifetime
  total cannot reconstruct the first day of an older post.
  [Public API](https://github.com/nostrmash/nostrmash/blob/main/docs/openapi.yaml) ·
  [Performance query](https://github.com/nostrmash/nostrmash/blob/main/internal/store/read/author_analytics_performance.go)
  · [Retention](https://github.com/nostrmash/nostrmash/blob/main/docs/operations.md)

## The dashboard and its detailed views

Use **Analytics** in navigation, browser titles, and guides. Its canonical route is
`/dashboard/analytics`. Forward the old `/dashboard/post-analytics` URL with its query string so
saved post-history links keep their selected event. Keep the existing analytics for individual posts
under **Content** as the new views roll out. Introduce each section when it has usable data.

### What a creator sees

- **At a glance.** Put the account, completed week, timezone, and a compact focus selector at the
  top. Use the available width for one sentence in plain language, the count that supports it, a
  representative post excerpt or receipt target, and one specific action such as “Read 5 replies.”
  Keep source, as-of time, and “Why this?” beside the finding. People can stop here with an answer.
- **See the shape of the week.** Place a small seven-bar chart directly below or beside the lead.
  Plot received replies in the selected thread or sats received across the account. Label the unit,
  weekday, and scope. Provide an exact daily-values disclosure. Below this, link to both covered
  sections with compact account-week totals, including activity outside the highlighted thread. The
  chart, headline, and secondary links each state what they count.
- **Go one level deeper.** On desktop use a full detail route with the evidence list beside its
  summary. On phones use the same route as a single column. Put the week and metric above the list.
  Show a reply excerpt, time, and parent in Conversations. Show the receipt amount, time, and target
  in Support. The first tap reveals evidence; the next opens the public record. Back restores the
  same overview, scroll position, and keyboard focus. A copied detail link reapplies access checks.
- **Design the hard screens.** Mock and test a busy week, one event, no activity, delayed Support,
  and a corrected total. A chart for incomplete data ends in a labeled gap. A completely measured
  quiet week gets a concise summary. Test at 320, 390, and 1280 px, in both themes, with keyboard
  navigation and a screen reader. On a phone the lead and its evidence action should appear before
  the first scroll at normal text size. Preserve legible reflow at large text sizes.

### Destination as the feature grows

| Surface                   | Creator question                             | Evidence and next action                                                                                                                                                                                                                                                          |
| ------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview                  | What changed for this account?               | Show one finding aligned with the creator’s goal, then activity, participation, and support for the selected period. Each measure opens its source view with the same profile and date range. An uneventful week can show the last meaningful change and its date.                |
| Audience                  | Who is finding my work or coming back?       | Show indexed followers at a point in time and distinct public accounts that interacted during the period. Show net follower change once comparable dated observations exist. Explain the lookback for first-seen and returning participants. Open the contributing conversations. |
| Conversations             | Where is there a discussion worth joining?   | Include mentions of the creator, replies in threads they participated in, and new activity on older work. Distinguish addressed mentions, direct replies, and whole-thread activity. Link directly to the relevant branch so the creator can respond.                             |
| Support                   | Where is financial support coming from?      | Show period sats and receipts received, profile-directed support, support for particular works, and any unattributed remainder. Distinguish anonymous receipts from identifiable repeat supporters. Open receipt evidence or a related zap goal.                                  |
| Content                   | Which work is worth revisiting?              | Search notes, replies, and articles across clients, with private SFS queue filters when available. Compare similar posts at the same age, inspect quote and thread detail, or draft a follow-up. Preserve position and filters on Back.                                           |
| Publishing & distribution | Did my publishing workflow deliver reliably? | Use SFS records for scheduled vs published work and relay acknowledgments. Use NostrMash sightings for public distribution. Drill into a failed queue job or relay report. Date and label each source and offer the appropriate existing SFS action.                              |

Treat **Patterns** as comparisons within each section. Timing belongs with conversations or
publishing, recurring supporters with support, and format comparisons with content. Share account,
period, and timezone controls across sections. Carry the originating scope into detail views.
Switching accounts should clear account-specific selections and cached private evidence.

### Visual design and interaction

- **The phone sets the hierarchy.** At 360–390 px, the first screen should show the date range, one
  account-level finding, its period, and the evidence action. In Content, show the recognizable
  post. Put the long-form explanation behind “How this was calculated.” A media-only post gets a
  thumbnail with meaningful alt text when available and a compact fallback such as “Photo note · 11
  Dec.” Render failed or sensitive previews according to existing media preferences. Let captions
  wrap. Give each post a real detail route so a tap on the newest note can never land below 100
  older ones.
- **Give the desktop layout room.** Use a wide reading column for the finding and chart and a
  narrower column for the contributing threads, receipts, or posts. Keep the Content view dense
  enough for scanning. A reader should be able to follow a metric across aligned rows and open two
  posts for comparison. Move the secondary column below the finding on small screens. Preserve
  existing links with `?event=` through the route transition.
- **Make the evidence the visual centerpiece.** Use the existing SFS type scale, violet selection
  and focus tokens, neutral surfaces, and tabular figures. Give a selected post a solid line, the
  historical median a labeled dashed line, and the middle half of past results a subdued band. A
  visible gap means measurement was unavailable. Stop an in-progress line at its actual age. Use
  direct labels and one unit per chart. Keep units such as sats and counts on separate scales.
  [SFS theme](../app/tailwind.css)
- **Use language creators can act on.** “8 replies in its first day · typical 3” fits on a phone.
  Tapping the comparison reveals the ten earlier notes, their results, exclusions, and the period
  used. Put “Last checked 6 min ago · NostrMash” next to the figures it describes. Show the last
  successful count and its age when refresh fails. Distinguish pending, indexed zero, missing,
  partial data, collection paused, and retrying. Make the next expected check visible when known.
- **Design both themes and every input method.** Supply a text summary and values table for charts,
  keyboard access to every datum and action, visible focus, meaningful heading order, and
  reduced-motion behavior. Test touch targets of at least 44 px, zoom and 320 px reflow, long
  labels, and screen readers. A screen-reader user should be able to identify the standout post and
  open its comparison in the same order as a sighted user. Use WCAG 2.2 AA as the release criterion.
  [W3C accessibility reference](https://www.w3.org/WAI/WCAG22/quickref/)

## Use NostrMash as the measurement system

NostrMash should own public event interpretation, deduplication, deletion handling, indexed scope,
durable aggregates, and metric definitions. Feed both NostrMash.com and SFS from the same
projections. SFS should own account access, collection entitlement, saved observations, timezone,
private queue and draft context, creator goals, and actions. A post published from another Nostr
client should qualify for the same public measurements when indexed. Private workspace labels and
draft text stay in SFS.

The API names below refer to existing routes in the
[NostrMash OpenAPI contract](https://github.com/nostrmash/nostrmash/blob/main/docs/openapi.yaml).

| Creator use                            | Reuse today                                                                          | Work needed before presenting the result                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account and audience                   | Profile summary, indexed followers, and author activity summary                      | Record dated follower observations and their coverage. Current follower count is a point-in-time measure. Derive returning participants from deduplicated interactions by pubkey with a covered prior period. An account can reply without following.                                                                                                                                                                                                                             |
| Conversations across the network       | Profile mentions, authored replies, thread summary and activity                      | Merge overlapping evidence by signed event ID and group by root. Distinguish active branches from an old thread with a large lifetime count. Support older threads and weeks with no new authored notes.                                                                                                                                                                                                                                                                          |
| Recognize a post and verify its totals | Note summary, event counts, note replies and actions, event zaps, events batch       | Contract-test the note-summary counters against NostrMash.com. The batch API already carries counters. Verify or extend it to emit the same projection identity, per-field availability, and as-of metadata before using it for the ledger. Support partial success per event.                                                                                                                                                                                                    |
| Review the week and find a standout    | Author analytics `insights`, `summary`, `performance-summary`, `top-notes`           | Reuse cadence, media mix, and eligible summaries. Name the population and time basis on each metric. The weighted top list supplies candidates. Exact goal-based rankings need a full eligible set or an upstream metric sort. Sorting a truncated weighted top list will miss winners.                                                                                                                                                                                           |
| Understand a conversation              | Note root/parent context, thread summary and activity, replies, quote/repost linkage | Show direct replies, thread participants, depth, and recent activity with distinct labels. Link to the actual discussion. Nested replies can share a root, so avoid summing root totals across posts. Support quotes as a distinct way a note travels.                                                                                                                                                                                                                            |
| Understand support                     | Per-event zap receipts, author analytics `zaps`, zap-goal progress for goal events   | Show sats and receipt counts separately, with note attribution where available. The daily series is date-bounded. Top-level inbound and repeat-zapper fields currently read lifetime edges. Give them explicit scopes or add a windowed projection before calling them weekly. Test partial-field failures as well as empty results. Keep nutzaps separately identified. [Zap handler](https://github.com/nostrmash/nostrmash/blob/main/internal/api/handlers_ecosystem_stats.go) |
| Compare content and timing             | `grouped-notes`, `topics`, `media-mix`, `activity-windows`, `posting-patterns`       | Group public hashtags and supported metadata in NostrMash. Join private queue membership inside SFS. Label the timing chart “When interactions arrived.” Existing time-of-week buckets are UTC. Use dated buckets for accurate timezone and daylight-saving conversion, or label the aggregate UTC.                                                                                                                                                                               |
| See distribution                       | Event `seen-on`, profile relay diagnostics, SFS per-relay publish acknowledgments    | Show “Accepted at publish” and “Later observed by NostrMash” as separate timestamped facts. Missing observations mean unknown. Give a distribution diagnostic for individual posts. Reader impressions, audience online, and engagement per view would each require a valid independent measurement.                                                                                                                                                                              |
| Find the next post                     | `recycle-candidates`, related notes, hashtag history and emerging hashtags           | Offer an older note with its age, qualifying metric, and most recent SFS reuse. Contextualize a relevant rising topic with distinct-author activity and its window. Topic popularity is a prompt for an experiment. Draft or queue only on the creator’s action. [NostrMash ranking methodology](https://nostrmash.com/methodology)                                                                                                                                               |

### Weekly data contract

The existing direct-replies route is scoped to an event. The received-zaps route under
`users/{pubkey}/zaps` lists receipts with a bounded limit. The similarly named
`authors/{pubkey}/zaps` reads sent zaps. For account-week evidence, reuse the canonical reply
contributions and inbound receipt projections behind those reads. Prefer one bounded, indexed
account-week query per family with a stable cursor over scanning every authored note. Return indexed
evidence counts, UTC window bounds, and a replayable revision. Derive seven local-day buckets from
those evidence rows in SFS. Track lag or gaps per family. “Covered” describes NostrMash’s indexed
scope. If the upstream cannot attest to a covered week, keep that family provisional. SFS can cache
the bounded weekly evidence for a revision so opening the detail page reconciles with the headline
even as the index advances. Confirm plans, latency, storage and correction behavior with both small
and high-volume accounts.

### Longer-term NostrMash investments

1. **One metric dictionary across account and content views.** Start each definition with its
   subject (profile, public participant, event, thread, or relay), unit, and time basis
   (point-in-time, activity during a period, or age since publication). Define a versioned metric
   dictionary for reaction event types (including emoji and negative reactions), unique actors,
   direct replies, thread replies, reposts, quotes, verified zap receipts, and msats. Record target
   event ID or address, self-interaction policy, dedupe key, deletion/replacement rules, and
   attribution to note vs profile. Define when long-form revisions share a work and when the UI
   shows an individual revision. Document exact rules with executable fixtures from both clients.
   Return the measurement source, projection version, per-metric availability, time covered, and
   last processed time. A recent SFS HTTP check is a separate timestamp.
2. **Account history.** Collect dated follower snapshots and daily profile activity for accounts
   with access to Audience. Test the existing dated zap series against retained receipts before
   exposing period totals. Add explicit profile, content, and unknown attribution. Deduplicate
   distinct accounts across events and sections. Verify a week with zero new publications, a change
   in indexed relay coverage, and a profile zap with no note target. Flag incomplete lookback when
   inferring returning participation.
3. **Durable post-age measurements.** Derive hourly buckets through the first 48 hours and daily
   buckets through day 30 for a bounded initial population. Store exact first-hour, first-day, and
   first-week checkpoints using the half-open interval from publication to the cutoff. Keep those
   checkpoints beyond raw retention. Process signed event time, retain observation time, handle late
   arrivals, and expose when a checkpoint is provisional or corrected. When a deletion, duplicate
   delivery, or late parent changes a total, replay the compact contribution or apply a reversible
   delta. Verify storage per event and replay cost before expanding coverage. Return an explicit
   coverage start on historical imports.
4. **Comparable posts and time series.** Provide a batched read of milestones and a paginated,
   metric-sorted read of eligible author posts. For public cohorts, add sample size, median,
   quartiles, exclusions, and IDs for drilling into a page of evidence. For calendar charts build
   author series for interactions received on any eligible post during the interval, including older
   posts. Give each series its time basis. Support application-side joins over bounded batches for
   private SFS cohorts.
5. **Deeper Nostr questions.** Add windowed distinct and returning public participants, repeat
   support, and fraction of sats from the largest receipt. Define “returning” against an explicit
   lookback and preserve anonymous zap attribution. Add reply and quote propagation and public relay
   sightings with timestamps. Explore public bookmarks, polls, and zap goals as format-specific
   detail modules. Validate inferred metrics and small-group suppression before broad release.

**Comparison rule for Content.** Start with the same author’s earlier root notes, same format, last
90 days, and complete eligible 24-hour coverage. Exclude the selected event and known duplicates.
Show exact results for sparse data. As an initial product threshold, show a median and middle-half
range at ten eligible peers. If a format has too little history, explicitly offer “Compare with all
your notes” and show the new denominator. Keep hypotheses descriptive, prefer absolute differences
for sparse or zero baselines, and show individual posts behind every claim. Use complete horizons
for experiments and compare an in-progress post only to observations at its current age. Treat
strong differences across many explored cohorts as leads to validate prospectively.

### Three Nostr-native ideas to build

- **A conversation came back.** An article from last month received a new quote and three new
  replies. Show the quote, the active branch, and the original article together. Offer “Open
  conversation” and “Draft a follow-up.” Verify the public event references and timestamps before
  describing a connection. This makes older work worth revisiting even during a week when the
  creator published nothing.
- **A post brought people back.** Show how many distinct public accounts replied to several
  installments of a series, alongside first-time participants within the measured lookback. Let the
  creator read the threads that sustained interest. Use aggregate counts by default, show the
  observation window, and suppress small cohort breakdowns. One person may operate several pubkeys.
  Label the unit “accounts.”
- **Support took a different shape.** One article received 1,000 sats in one receipt and another
  received 900 across nine receipts. A writer seeking recurring support may want to continue the
  second topic. Let them rank by sats, receipt count, or identifiable repeat supporters, inspect the
  attribution, and draft the next installment. A large gift stays visible without dominating every
  ranking.

Start with deterministic findings whose evidence can be reproduced. Consider generated prose only
after creators find the underlying comparisons valuable. Any generated sentence should cite the same
measured values, horizon, and sample that the creator can inspect.

## Release in usable slices

1. **Weekly analytics for all accounts.** Ship the free overview and paid findings, conversation and
   support evidence, Audience, and saved history. Keep direct post links working. Check upgrades,
   downgrades, expired plans, linked accounts, and attempts to open another account’s saved review.
2. **Improve content comparisons.** Add durable first-day and first-week checkpoints in NostrMash,
   then release same-age comparisons and faster discovery in the paid Content view. Test sparse
   profiles and notes published from other clients.
3. **Deepen Audience and Support.** Add dated follower observations, more flexible windows, and
   recurring support with an explicit lookback. Use coverage and consistent attribution before
   reporting changes or repeat participation.
4. **Connect analytics to publishing.** Add queue reliability, per-relay evidence, follow-up drafts,
   recycling, and exports as their evidence and workflow integration become ready.

## Validate as each change ships

Use the
[16:15 UTC note](https://nostrmash.com/notes/2295685e016403cc876b6be2c9fd9187d9818640dfa4de6570ac235a169a397b)
and the
[10:17 UTC note](https://nostrmash.com/notes/0b55e105f4dfec7fb4d3371284a716e8874f2ab08d13c0a27a48cdfe6b992541)
as known public cases. Compare exact event IDs, projection revisions, time bounds, and checked-at
timestamps. Test accounts with a quiet week, heavy interaction, a profile-directed zap, and activity
on posts published elsewhere. Keep a reproducible fixture for cases that require exact timing,
including daylight-saving changes, late evidence, corrections, and failures.

For each release, verify totals against the daily buckets and evidence rows. Open both tiers on a
phone. Confirm a creator can explain the window and get to specific evidence within a minute on a
paid plan. Track freshness, empty and partial results, actions after viewing insights, and changes
in repeat use after release. Use feedback and reconciliation to prioritize the next improvement.

### Engineering and release checks

- **Keep the dashboard fast and collection fair.** The loader reads saved data and requests a
  background refresh. Use a retryable publish outbox, idempotent jobs per user/event/checkpoint,
  bounded batches, jittered backoff, per-account quotas, and backfill cursors. Keep checks for older
  posts progressing during a publishing spike. Use cached server-side reads and lazy-load expensive
  detail. Exercise paginated catalogs and an external index outage on mobile.
- **Track where time is lost.** Measure publication to first index visibility, first visibility to
  SFS snapshot, and publication to displayed snapshot separately. Show queue age, never-collected
  inventory, freshness by post age, source mix, and parity discrepancies by metric and projection.
  Probe known posts at matching cutoffs. Alert on persistent divergence or stalled collection. Track
  sample coverage by metric, event kind, and date.
- **Test Nostr edge cases on both sides.** Maintain a shared golden dataset with positive, negative,
  and custom reactions, multi-relay duplicates, self-interactions, deleted and replaced events,
  direct vs nested replies, quotes, anonymous and repeated zaps, late ingestion, data expiry, and 0
  vs unknown. Test upgrades from legacy observations with unknown provenance. Recompute after replay
  and migration. Exercise isolated accounts and paused subscriptions. Compare live values with their
  timestamps and exact source.
- **Deploy by capability.** Land backward-compatible NostrMash schema and API changes, verify the
  live projection and its retention boundaries, then deploy the SFS consumer to all eligible plans.
  Verify capability access by plan and preserve the ledger during upgrades. Verify database
  migration, webhook-deployed revision, worker throughput, and a real post reaching the UI after
  each rollout.

### Operating targets

Keep the existing collector target of a canonical snapshot for at least 95% of eligible newly
indexed SFS posts within 15 minutes of index visibility. Report total publish-to-snapshot lag and
still-unindexed posts alongside it. Measure weekly coverage separately for free and paid accounts.
Target mobile p75 largest contentful paint under 2.5 seconds and interaction latency under 200 ms.
Record query latency, rows scanned, and cost per reviewed account-week under the busy-account
fixture. Set the expansion budget from those measurements.
