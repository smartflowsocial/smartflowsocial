# Analytics

Analytics is available to every signed-in account at `/dashboard/analytics`. Free accounts receive
weekly reply and zap aggregates. Active paid plans also receive findings, evidence, Audience, saved
reviews, content history and comparisons, and publishing diagnostics. SFS checks entitlements on the
server, including on CSV downloads and follow-up actions.

## Deploy

1. Deploy NostrMash with the weekly analytics read. The API retention setting needs to match its
   worker. NostrMash confirms a period when all enabled relays in `INGESTOR_RELAY_URLS` have
   uninterrupted processed live observations across it and the projection has settled. The relay
   scope is recorded with covered weeks. A reconnect or incomplete replay can leave a gap. Without
   confirmed coverage, positive observations are shown and empty weeks stay pending.
2. The default SFS Docker command applies Prisma migrations before starting the web and worker. For
   an overridden start command, apply the migrations before starting either process. Use the same
   `NOSTRMASH_BASE_URL` and optional API token for both processes.
3. Open Analytics under free and paid accounts. Verify the weekly totals, a paid evidence link, and
   an existing post-history link. Confirm a previously paid account can see the free overview after
   downgrade.
4. For post-age comparisons, deploy the NostrMash creator milestones endpoint and its migration
   before the SFS drill-down. Spot-check a covered measurement and an older post with missing
   history. Use the same dates for the catalog and its CSV export when checking the results.

## Collection and troubleshooting

The Overview collector reads NostrMash's `performance-week` projection at eight exact local-midnight
boundaries. It saves the response by owner, active profile, interval and plan scope. Paid captures
also check the preceding week when its coverage remains incomplete. Weekly replies and account
support remain available through the existing weekly contract during source outages. The client
labels recorded totals and only compares confirmed weeks with matching metric definitions and relay
scope.

Deploy the NostrMash endpoints `performance-week`, `follower-activity` and `shares/{id}` before
promoting the SFS release that uses them. Apply the `analytics_performance_weeks` migration through
the normal SFS deployment. For a signed-in smoke check, select Reposts on Overview and reconcile its
seven values and ranked works with the source response. Check the free response, the paid top-post
links and the newest measurement time. Verify the expected revision of both the web service and the
collection worker.

To check Audience, open Follower activity and compare a covered window with the corresponding public
activity cohort. Accounts are deduplicated within each window. If two recent shares overlap, their
individually linked responses remain visible and later account activity is withheld for both shares.
Check queue medians against covered 24-hour post checkpoints. Confirm that a pending reuse removes
the recommendation from the next Overview load.

Paid Account trends reads saved weekly performance for up to 52 weeks at a time. The metric selector
covers interactions, reactions, direct replies, reposts and notes published. The chart leaves gaps
where captures are unavailable. It shows a change only when every week in both periods is covered
under the same definition and relay scope.

The queue publication migration records the queue ID and label when a note or article receives its
final published event ID and time. A queue rename, deletion or later edit to a post preserves that
historical record. Earlier posts can still use their current queue assignment. The performance view
labels inferred assignments and includes captured reuse counts. Publication facts stay in
SmartFlowSocial and participate in history export and clearing.

Opening Analytics schedules an account automatically and allows a short first lookup. The worker
checks due accounts every minute, with at most 16 accounts per pass and four requests at a time. It
refreshes active free accounts every six hours and paid accounts hourly when data is available.
Missing evidence is retried in 15 minutes. Accounts remain scheduled for 30 days after viewing
Analytics. The paid post collector continues its regular discovery and history sweep on the
configured interval. While collection is enabled, a separate five-minute pass checks up to eight
recent SmartFlow publications, with up to two per profile. It uses the same canonical source,
server-side plan check, and database claim as the regular collector.

NostrMash returns bounded evidence. The 1,000-row cap per family protects the query and response. A
family over that cap reports limited coverage. SFS stores aggregate weekly data for free accounts
and a paginated evidence revision for paid accounts. Older detailed revisions expire after 45 days.
The Audience week-over-week comparison requires two covered weeks. Anonymous and unattributed zap
receipts can contribute to indexed support totals. The amounts are sourced from signed Nostr
receipts.

Both plan tiers can open the shared NostrMash definitions from **Data coverage**. The coverage
details show why direct replies and support are covered, observed, pending, or limited. New saved
reviews include the NostrMash measurement time and retention floor for that read. The SmartFlow
check time can advance independently. Reviews saved before the upstream contract changed keep their
original evidence and show the coverage status recorded at the time.

Paid Account trends opens on four completed local weeks and can display up to 52 weeks of saved
totals. It compares with the immediately preceding period of equal length. Each metric shows the
number of weeks that contributed and only reports change with confirmed coverage and matching
measurement definitions across both periods. Weekly values link to retained evidence. **History**
pages through saved weeks, daily follower snapshots, and fixed-age content checkpoints. Weekly rows
include publishing outcomes where captured. Paid aggregates are kept for the lifetime of the
account, with the original scope, coverage, check time, and source when available. Detailed weekly
evidence expires after 45 days. Older rows with an unknown timezone are shown in UTC.

**Follower trends** opens from Audience and the follower archive. It reads up to 365 local days from
the saved NostrMash observations, shows the latest recorded check per local day, and compares the
first and last observed days. A single observed day can show a count. Two distinct observed days are
required to report change. The archive stores one snapshot per UTC day. The chart uses the creator’s
timezone and leaves gaps for days without a saved observation. The latest Audience review opens the
follower chart through today. Earlier reviews open through their local week end.

Detailed collection requires paid access. Saved history can be browsed again after re-upgrade.
Owners on any plan can download a JSON Lines archive or clear saved Analytics from **History**.
Clear removes saved measures and weekly evidence under an account lock, and recovery cannot write an
older weekly period or archived content checkpoint across that boundary.

The paid Analytics navigation carries the selected completed local week across Overview, Audience,
Conversations, and Support. Content and Publishing open with that date range, and Content offers
**View all dates** to return to the full catalog. A saved review keeps its original evidence and
timezone. When only archived totals remain, the week keeps its totals and shows that detailed
evidence has expired. Calendar views label weeks outside their source retention. Browser Back
restores keyboard focus to the weekly finding action or the post’s History link after a drill-down.

Paid weekly reviews save the finding order, focus, selection reason, and rule version with the
evidence revision. A historical review reopens with its saved finding after the creator changes
focus. The overview dates changes in comparable reply, receipt, and sats totals when a newer
revision arrives with at least the previous coverage.

**Recover earlier weeks** checks up to three prior weeks against NostrMash’s current retention
cutoff. New background refreshes also check one eligible prior week per paid account, prioritizing
missing history and then the oldest provisional review. The app uses a shared five-minute check
lease and revisits provisional history after 24 hours. Historical recovery leaves saved counts
available when NostrMash later reports weaker coverage. A week outside the retention window can
still display its saved review. A week with no saved evidence remains unavailable.

## Paid detail views

- Content combines public indexed posts with private SmartFlow queue context. The first-hour,
  first-day, and first-week checkpoints are separate from lifetime counts. Cohort statistics require
  ten earlier notes with confirmed coverage. NostrMash saves checkpoints it can measure before raw
  interaction retention expires, so earlier history can have gaps.
- Post age curves cover original notes and exact article revisions. NostrMash saves hourly
  cumulative values through hour 48 and daily values through day 30. A scheduled paid refresh
  captures at most 20 due series per account from its recent 100 notes. Opening an individual note
  can fill its due checkpoints. The chart displays gaps where a measurement is unavailable and draws
  a comparison only where at least ten earlier same-format notes have verified coverage at that age.
  NostrMash can replay corrections for enrolled posts through 120 days after publication. SmartFlow
  saves first-hour, first-day, and first-week checkpoints independently so those exact points remain
  available when a source curve is unavailable.
- The paid Engagement over time view displays up to 30 completed days at once. It passes exact
  local-midnight Unix boundaries so short and long daylight-saving days stay intact. The query
  counts interactions by event time, including on earlier notes and articles. The paid worker checks
  the rolling source window for all five metrics once a day per account, with a two-hour retry after
  an incomplete capture. Viewing a recent period also saves its measured days. Older dates and
  source outages use saved counts at matching bounds. The archive keeps coverage, source check time,
  and the latest correction time. Unmeasured days stay blank. The selected day links to up to eight
  contributing notes or articles while their source evidence is available. Content zaps here require
  an event reference. Use account Support for profile and address-only receipts. Daily counts are
  included in the owner’s JSON Lines export and history reset.
- New activity on older work is a paid Conversations view. NostrMash checks the most recent 200
  original notes and articles published in the 90 days before the selected window. It combines
  signed direct replies and quotes, keeps one evidence row per event, and shows up to six works.
  Quote addresses attach to the current edition. Counts and empty results describe indexed
  observations in the sampled catalog.
- Content previews use one bounded NostrMash event batch per visible catalog page and a canonical
  event read for the opened post. SmartFlow checks the requested IDs and author before using the
  public captions, article titles, media descriptions, and content warnings. Photo thumbnails load
  from a known Blossom origin. Other media uses a compact label. The initial page response includes
  the preview and a chart that works before JavaScript is active. Upstream preview failures use the
  catalog excerpt.
- Compare two notes reads measurements for two events scoped to the current creator. The headline
  uses the latest age with a measurement for both. The chart and exact values keep each note’s
  unavailable points and observed coverage visible. Copied links recheck account and plan access.
- The scheduled Content sweep prefers NostrMash’s canonical counts batch. A verified member carries
  its source measurement time and projection version into history and the export. Members without
  usable counts still go through the individual summary and cache checks.
- Opening a thread from Weekly Conversations shows lifetime indexed replies, distinct public keys,
  deepest reply level, and the last indexed activity. The weekly evidence still uses the selected
  dates and counts replies to the creator’s work. A selected work in Support shows lifetime zap goal
  progress when NostrMash identifies that event as a goal owned by the creator.
- **Poll results** in Content lists indexed public polls. Each selected poll shows distinct
  respondents and option share from its declared relays. Public bookmark counts in Post history show
  current indexed saves. They change when a public list changes.
- **Comparable notes** reads the full covered same-author cohort from NostrMash’s saved fixed-age
  checkpoints. It shows the eligible sample and uncovered exclusions, and opens metric-sorted
  evidence in pages. The median and middle half require ten eligible original notes. A positive
  observation on the selected note appears with its own check time when coverage is unconfirmed.
- **Queue comparison** joins private SmartFlow queue membership to saved NostrMash checkpoints
  inside SmartFlow. It considers the newest 300 tracked original notes published in the same queue
  in the preceding 90 days. Missing and provisional checkpoints are listed as exclusions, and only
  confirmed measurements contribute to the median and middle half. Evidence links open the notes in
  SmartFlow. The comparison works from the paid archive during a source outage and respects a
  history reset.
- Article history includes exact revision checkpoints and an age curve, using references to that
  signed event ID. The account-level views include activity addressed to a work. Earlier revisions
  of the same article stay distinct. An upstream index gap keeps the revision provisional.
- **Posts to revisit** pairs NostrMash’s public engagement ranking with the most recent published
  SmartFlow recycle recorded for that source. New copies record their source when the draft or queue
  item is created. Only completed publications appear as reuse. Older copies without a recorded
  source omit the date. Rising topics intersect the profile’s recent topics with NostrMash’s
  emerging hashtags and show the distinct posting accounts on one completed UTC day.
- Post history labels lifetime totals with their recording time and source. If a newer attempt has
  yet to replace the saved totals, its timestamp appears separately. The collection sweep keeps the
  last usable totals through a source outage.
- Paid Post history reads reaction types from the NostrMash counts endpoint for the opened event.
  The breakdown shows the response time, the total, and how many reactions the returned types
  account for. When the source total differs from the saved snapshot, both figures remain visible.
  An invalid or unavailable breakdown leaves the saved totals intact.
- Audience stores one indexed follower observation per UTC day. An observed change needs at least
  two saved dates. Returning reply accounts and public supporters use covered preceding weeks.
- Audience and Support offer one-, two-, and four-week lookbacks. Audience deduplicates public keys
  across direct replies and publicly attributed zap receipts and shows daily counts. Combined
  returning participation requires confirmed coverage in both families across the entire lookback.
  Small groups and their complements are withheld. The durable aggregate archive contains counts and
  input revisions. Participant identifiers follow the detailed evidence schedule.
- Participation by series is available from paid Audience and Topics. It counts distinct public keys
  replying directly to original notes tagged with the selected hashtag. It uses a completed local
  week and a preceding 14-day lookback. Both periods need confirmed indexed coverage to report
  returning and first-observed counts. Small groups and their complements are withheld. Contributing
  notes link to the public conversation, and the API returns no participant IDs.
- Support by work ranks content by sats, receipts, identifiable public supporters, or returning
  supporters when the current and preceding local weeks both have confirmed coverage and public
  attribution. Small returning groups and their complements are withheld. Each row opens receipts
  from the same saved review and shows the share from the largest receipt. Anonymous receipts
  contribute to amount and receipt totals. A tracked work can start a linked follow-up draft.
- Publishing dates apply to scheduled work and completed publications on their respective timelines.
  Relay acceptance comes from SmartFlow. Later relay sightings come from NostrMash. Failed items
  link to their existing editor, including articles and attached follow-ups.
- Choose a relay count in **Publishing** to inspect the SmartFlow attempts behind it. The report
  uses the selected local dates and shows each record's saved time and its acknowledgement time when
  available. An individual public check queries NostrMash for that same event and matches the relay
  address, including its path. No matching sighting and an unavailable source have separate states.
  SmartFlow requires saved NostrMash index evidence before sending an event ID to NostrMash. Report
  links use account-scoped record IDs.
- **Queue reliability** follows notes and articles whose saved SmartFlow slots are due in the
  selected local dates. It groups current outcomes by queue and lets creators filter and page
  through the underlying records. A publication by 15 minutes after its slot counts as on time.
  Active items still awaiting publication after that grace period show as overdue. Held items,
  failed items, and publications with missing timestamps stay visible. The view uses the current
  publishing records, so reschedules and removals can change past results.
- **Saved queue history** displays up to 52 completed weeks at a time. Choose an earlier end date to
  browse older captures. SmartFlow saves the first paid measurement from 24 hours after the week
  closes, including each queue's aggregate outcomes, the original timezone and UTC bounds, the
  on-time allowance, and the capture time. It keeps that measurement through later edits to
  publishing records. Older weeks without a measurement remain gaps. The export includes these
  aggregates in each publishing record. A history reset removes them and blocks capture for weeks
  that started before the reset.
- Conversation activity shows public mentions, quotes, and authored replies. The indexed feed can
  contain gaps. The weekly review continues to reconcile against its saved direct replies.

Check the worker’s log for `Weekly analytics evidence unavailable` and query the weekly endpoint for
the exact public key and UTC bounds. Compare the returned coverage and revision with the review. For
post counts, compare with the canonical NostrMash note summary at a matching cutoff.

The shared weekly fixture lives at `tests/fixtures/analytics/weekly-v3.json` in SmartFlow and
`internal/api/testdata/analytics-weekly-v3.json` in NostrMash. Keep the fixture byte-identical when
changing the weekly projection. Producer tests read the projection from PostgreSQL, including a
removed event and signed zap attribution. Consumer tests reconcile the same revisions with the daily
chart and finding selection across a daylight-saving boundary.

## Collection telemetry

Open **Admin → Analytics → Creator Analytics quality** for current first-snapshot timing, mobile
performance, weekly coverage by tier, and finding preferences. The report works without a Prometheus
connection. The freshness denominator includes timed canonical snapshots and independently confirmed
indexed posts whose 15-minute window elapsed while they still awaited a canonical snapshot. The
probe checks up to 60 outstanding posts, oldest first. Posts absent at the source and still-open
windows are counted separately. Untimed canonical snapshots, unusable source results, and posts
above the probe limit make the sample partial. The report includes total publish-to-snapshot p95 and
coverage among saved free and paid account-weeks. Mobile p75 gives a bucket range and sample count
over seven UTC dates. Mobile buckets store counts only and expire after roughly two weeks.

A weekly view waiting for its first measurements shows the next known refresh and the next local
week boundary. The raw retention date appears when NostrMash provides it. Confirmed coverage still
depends on the source evidence for each metric and week.

### Busy account-week query budget

On PostgreSQL 17, the weekly evidence queries returned 639 direct replies and 125 receipts from a
synthetic busy creator week with 50,000 unrelated reply rows and 10,000 unrelated receipts. Across
three warm `EXPLAIN (ANALYZE, BUFFERS)` runs, bounded reply lookups took a median 4.2 ms and used
5,449 shared buffer hits. The reply projection read 639 indexed contributions, made 639 reply and
edge lookups each, and made 80 parent lookups. The preceding query took 9.0 ms and 17,520 buffer
hits, including over 60,000 unrelated parent candidates rejected by its index scan. Zap evidence
took 1.0 ms and 1,011 buffer hits while reading 125 indexed receipts.

Use the combined 5.1 ms median and 6,460 warm buffer hits as the evidence-query baseline per account
week. Keep an expansion within twice that fixture cost before raising the 1,000-row cap per family.
These figures measure local SQL execution. Production checks include connection and request latency,
projection readiness, and receipt parsing.

When two qualifying findings differ, **Why this finding?** offers both activities in an order that
is stable for the creator’s week and varies across accounts. Only the first submitted preference
counts. The admin report groups responses by ranking rule and display order. These are voluntary
preferences among creators who opened the comparison. Use the separate exposure and action metrics
to assess behavior. Preference rows expire after 45 days and are removed with a history reset.

The existing protected Prometheus endpoints expose these collector metrics. Scrape both the app and
worker to include viewer-triggered reads and background sweeps.

- `analytics_weekly_refreshes_total` records weekly evidence by plan, family, and coverage state. An
  unavailable attempt means the refresh failed to save a usable review.
- `analytics_weekly_refresh_duration_seconds` measures each claimed refresh through the source read
  and evidence write.
- `analytics_weekly_finding_interactions_total` groups exposures, evidence opens, and feedback by
  whether the displayed finding matches the most recent eligible candidate. Use it to compare
  behavior across releases.
- `analytics_post_snapshot_checks_total` distinguishes saved NostrMash and Nostr cache totals, an
  index miss, and a source outage. It excludes checks skipped before contacting the source.
  Individual note summaries and exact event reads require NostrMash support for
  `lookup_status=explicit`. A temporary lookup failure that looks like a 404 on older servers cannot
  be distinguished from absence there. On HTTP 429 or 503, let the next scheduled check try again.
  The sweep records an unavailable check and writes no observation. A confirmed `404 not_found`
  still allows a usable cache thread to supply counts.
- `analytics_post_sweeps_total` and `analytics_post_sweep_last_success_timestamp_seconds` expose
  scheduled sweep health. A completed sweep can still have misses or no active accounts. Pair sweep
  age with the per-check outcomes when investigating a stall.
- Each paid sweep can sample one newly stored NostrMash snapshot. The probe reads the counts
  endpoint for the same event and asks the note summary again. A summary change or unavailable read
  gets its own outcome in `analytics_post_parity_checks_total`. A stable repeated summary with a
  disagreement increments `analytics_post_parity_differences_total` for the affected metric and logs
  the note ID prefix. The Prometheus rule flags repeated differences over four hours. Check the note
  in NostrMash and compare both projections at the same cutoff before interpreting an alert.
- `analytics_document_web_vital_seconds` records LCP and INP from full Analytics page loads with a
  signed-in browser. The mobile segment uses compact touch viewports under 768 px. The histogram
  excludes client-side route changes, and INP requires a browser interaction. Inspect the sample
  count for each metric together with its p75. Targets are 2.5 seconds for LCP and 0.2 seconds for
  INP. Reports carry only the metric, its duration, and the device segment.
- `analytics_post_first_collection_seconds` separates SmartFlow publication to NostrMash index
  observation, index observation to first canonical snapshot, and publication to first canonical
  snapshot. The sample requires a SmartFlow note or article from the last 48 hours and an index
  timestamp in its first saved canonical summary. Publication and upstream clocks can differ
  slightly. If the index timestamp precedes SmartFlow's recorded publish time, omit that first
  stage. Posts with earlier saved counts or unavailable source timing remain outside the histogram.
- `analytics_post_recent_publications` and `analytics_post_oldest_recent_publication_seconds`
  measure the last 48 hours of eligible SmartFlow publications, including items awaiting a first
  check. An index miss means the last usable check could not find the event in NostrMash. Cached
  totals, source outages, and completed canonical collections each have their own state. Read the
  inventory and histogram together when assessing collection freshness.

```promql
histogram_quantile(0.75, sum by (le, metric) (
  rate(analytics_document_web_vital_seconds_bucket{device="mobile"}[24h])
))
```

```promql
sum(increase(analytics_post_first_collection_seconds_bucket{stage="index_to_snapshot",le="900"}[24h]))
  / sum(increase(analytics_post_first_collection_seconds_count{stage="index_to_snapshot"}[24h]))
```

[Prometheus alert rules](../monitoring/queue-slo-alerts.yml)
[Analytics plan](../analytics-product-plan.md)

Keep the worker on the durable-history release during an API rollback. Earlier workers still apply
the former age-based cleanup to aggregate history.

### Indexed follower observation provenance

SmartFlowSocial saves daily measurements of the existing NostrMash indexed follower count. A
response with `stats.availability: ready` can record a verified local zero. A pending or unknown
projection, an incomplete result or a legacy zero without availability leaves a gap. A positive
legacy response can still supply the existing series before the availability field is deployed. The
history export identifies this series as version 1 of the legacy indexed count and identifies
`checkedAt` as its observation time.

Difference between two saved values describes change in local index size. Follow and unfollow
activity, graph coverage and repairs can contribute to that change. Preserve the existing stored
values and dates. A future producer of versioned observed or qualified audience metrics needs its
own identified series and cutover date. Report comparisons only within one definition, and record
trust requalification separately from observed follow transitions. No historical recalculation is
needed for Phase 1 availability.

### Versioned local audience observations

`ANALYTICS_VERSIONED_AUDIENCE_ENABLED=true` is a staging capture flag. It makes one bounded request
to the native `/api/v1/profiles/{pubkey}/audience` route during an existing paid analytics history
check. Apply the additive audience observation migration before deployment. Keep the flag off in
production until the backend route, capacity and customer data policy are approved. With the flag
on, the paid Follower trends page adds a separate audience history table for the selected dates. It
shows observed and qualified counts and their gap statuses independently. Legacy history and scoring
keep their original definitions.

The history export adds a separate audience record with provider version `local-audience-v1`, an
observation check time, and independent observed and qualified evidence states. A ready count may be
zero. Pending, stale, unknown and unavailable values retain their own status and have no numeric
count. The capture keeps provider observation/computation timestamps, policy and generation when
supplied. A native route failure creates an explicit unavailable record in the versioned series.
Existing legacy counts continue under their own definition.

Each account has at most one row per version and UTC day, using the latest check. The new relation
stores evidence for that daily check without individual follower identities. It is included in user
export and clear-history and cascades on account deletion. Disabling capture hides the versioned
table and stops new observations. Stored evidence remains exportable within its approved retention
window.

#### Retention and capacity

`ANALYTICS_VERSIONED_AUDIENCE_RETENTION_DAYS` controls expiry for `local-audience-v1` independently
of the capture flag. Unset or `0` keeps expiry off. Approve an explicit whole number of at least 366
days before production activation. The minimum covers the longest 365-day local-date view across UTC
day boundaries. The UTC cutoff retains that many calendar days including today. Other versions and
legacy follower observations do not share this expiry policy.

Expiry uses the existing post analytics worker sweep. Each sweep selects up to 1,000 oldest eligible
rows from the `(version, day, userId)` index, skips row locks, and uses a two-second statement
timeout and 100-millisecond lock timeout. The next sweep checks the same oldest range. No resume
cursor is required. The sweep honors `POST_ANALYTICS_INTERVAL_MINUTES`. Unset the retention setting
or set it to `0` to stop expiry. Deleted observations can only be restored from an approved backup.
Roll back capture separately to stop new writes.

On PostgreSQL 18.7, an isolated fixture of 1,000 accounts across 366 days used 197,279,744 bytes for
366,000 mixed ready, pending and unavailable observations, about 539 bytes per row. The expiry index
cost 28,377,088 bytes. With only the primary key, the expiry query read and sorted 31,000 expired
candidates before claiming 1,000. With the expiry index it read the first 1,000 candidates directly.
Five indexed deletes of 1,000 rows took 3.09–3.37 ms and generated 108,000–111,416 bytes of
statement WAL. A 1,000-row insert generated 483,764 bytes of statement WAL and a same-day update of
1,000 rows generated 591,544 bytes. These synthetic measurements exclude production concurrency,
vacuum work, and WAL retention.

Successful paid background history checks generate at most one new row per distinct checked account
each UTC day. Repeated checks can update that row. A full daily capture over 366 days is about 188
MiB for 1,000 eligible accounts, 1.84 GiB for 10,000, and 18.37 GiB for 100,000 at the measured
footprint, before operational headroom. Collect only aggregate active check counts and compare
actual days with observations, update churn, table and index size, WAL, and vacuum against this
model before activating.

At the default hourly cadence a single worker can attempt at most 24,000 deletions per day. A full
batch in the `Versioned audience history expired` log prompts an expiry backlog check. Confirm
actual expiry throughput exceeds daily insertions after accounting for locks, missed sweeps and
backlog. An approved retention horizon and bounded expiry capacity are required before opening
capture to a larger cohort. Keep capture off if retention cannot keep pace.

Counts and daily differences describe the locally indexed graph. These observations contain no
relationship transition, coverage expansion or trust requalification classification. Do not mix the
two series or derive gains and losses from their differences.
