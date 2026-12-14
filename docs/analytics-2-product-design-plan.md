# Analytics 2.0 · Product and design implementation plan

Revised proposal · 13 December 2026 · Product, design and engineering · 35 minute read · Advanced

**A creator should know how their account is doing in ten seconds. Within a minute they should be
able to identify the work behind the result and decide what to publish, adjust or leave alone.**
After publishing, they should be able to check how that decision worked out.

The first version of this plan made a weekly conversation or zap the center of the experience. The
[current page](../app/features/analytics/WeeklyAnalyticsPage.tsx) and
[ranking rules](../app/features/analytics/weekly-review.ts) explain that bias. A creator whose
images spread through reposts could have an exceptional week and see a quiet dashboard. Analytics
2.0 starts with account performance, then connects public results from NostrMash to private
scheduling, queues and reuse in SmartFlowSocial (SFS).

## Contents

- [The first release](#the-first-release)
- [The dashboard](#the-dashboard)
- [Engagement and time periods](#engagement-and-time-periods)
- [Top Content](#top-content)
- [Audience activity and share impact](#audience-activity-and-share-impact)
- [Queue performance](#queue-performance)
- [Content Opportunities](#content-opportunities)
- [How to choose the lead](#how-to-choose-the-lead)
- [The rest of the product](#the-rest-of-the-product)
- [Measurement and storage](#measurement-and-storage)
- [Delivery sequence](#delivery-sequence)
- [How to judge the result](#how-to-judge-the-result)
- [Related documentation](#related-documentation)

## The first release

Ship four usable increments to all eligible creators. **2.0 is complete only when all four decisions
work end to end.** Each increment improves the same Overview. Preserve existing detail pages, URLs,
history and access controls throughout.

| Question                         | On Overview                                                                                             | Evidence and action                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| How did my work perform?         | Interaction totals, reactions, replies, reposts, publishing volume and support with changes where valid | Select a metric and inspect a day or comparison period           |
| Which posts explain that result? | A ranked, visual Top Content section independent of the headline                                        | Sort, filter and compare two posts on the same basis             |
| Which queues should I invest in? | Queue output, typical first-day performance, delivery and remaining slots                               | Compare eligible posts, check exclusions and open the schedule   |
| What should I publish next?      | Up to three specific Content Opportunities with reasons and reuse history                               | Inspect, draft, queue, snooze or dismiss, then check the outcome |

Start with a completed local week. Defer custom ranges, longer-term pattern discovery and advanced
experiments until the initial four decisions are useful. A creator who never schedules, recycles or
receives zaps should still have a complete engagement and Top Content experience.

### Design case for a distribution-led account

The following numbers are **synthetic test data**. They exercise metrics missing from the saved real
week below. Keep the two fixtures separate.

> **Reposts rose from 96 to 154.** Night Train went from 3 to 44, accounting for 41 of the 58
> additional reposts. **Compare the two weeks**

- The week has 28 new posts, 840 reactions, 126 direct replies and 154 reposts. That makes 1,120
  interactions, up from 960 (744 + 120 + 96). The selected metric changes the chart and ranking.
  Daylight leads interactions with 161 (118 + 31 + 12). Night Train leads reposts with 44 and has
  154 interactions (96 + 14 + 44). Night Train was published before this week. The other works share
  the remaining 805 interactions.
- Evening has a median of 8 first-day reposts across 12 images. Morning has 4 across 10 images. Both
  sets have complete 24-hour coverage. The remaining six posts came from another client. There is
  enough evidence to compare the two sets. The result alone cannot explain the difference.
- The next Evening slot is empty. A 63-day-old photo, Light Trails, earned 15 first-day reposts
  against a same-format median of 6 and upper quartile of 9 across 20 prior posts. SFS has the
  checkpoint and a reusable source. Show why it qualifies. Put a copy in the queue and verify the
  suggestion disappears immediately. A repeat tap must find the same copy.
- Run a second pass with zero zaps and no direct replies. Recompute the interaction totals. The
  repost finding, ranking, queue comparison and eligible photo should remain useful.

### A real week to design against

In the saved Nov 30–Dec 6, 2026 review for the Memes profile in Europe/Riga, NostrMash marked both
activity families as observed. The following numbers describe those indexed records. Use an
anonymized fixture with the same relationships for tests and design reviews.

> **Different posts led replies and sats.** Meme Checkpoint received 41 of 100 direct replies and 21
> sats. A photo with three replies received the most support at 46 sats from three zaps. **Compare
> the two posts**

The comparison opens both works in the selected week. It shows direct replies, distinct replying
accounts, receipts and sats side by side. A creator choosing a conversation starter can inspect the
prompt. A creator seeking support can inspect the photo and its receipts. Either can start a linked
draft when eligible. Keep the decision with the creator.

| Observed activity | Mon | Tue | Wed | Thu | Fri | Sat | Sun | Week |
| ----------------- | --: | --: | --: | --: | --: | --: | --: | ---: |
| Direct replies    |   7 |   6 |   9 |  51 |   9 |   9 |   9 |  100 |
| Sats received     |  26 |  99 |   5 |  62 |  21 |  13 |   5 |  231 |

Thursday accounts for 51% of replies. Tuesday accounts for 43% of sats, rounded from 99/231. The
week has 87 distinct replying accounts, 35 threads and 15 receipts. Thursday's 51 replies include 37
on Meme Checkpoint. Selecting Thursday should reveal that contribution immediately. There is no
basis here for claiming that Thursday is the best day to publish.

Use this real week to test an incomplete review. Its weekly evidence establishes replies and
support. Only a separate, compatible measurement can supply reactions and reposts. Missing
components leave the interaction total unavailable while the measured families stay visible.

### Access by plan

| Experience  | Free                                                                                                                                        | Active paid                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Performance | Latest completed week, posts, interactions, reactions, replies, reposts, zap count, sats, daily chart, status and one aggregate observation | Same summary plus comparisons, goals, breakdowns, attribution and saved periods                |
| Top Content | One leading public post with its metric and safe preview when verified                                                                      | Full rankings, filters, comparisons, benchmarks and post history                               |
| Audience    | One aggregate participation finding where supported                                                                                         | Public contributor rankings, follower activity windows, share timelines and follow comparisons |
| Planning    | Existing publishing controls remain available under normal product entitlements                                                             | Queue outcomes, inventory, personalized reuse suggestions, experiments and linked results      |
| History     | Owner export and clear controls for previously saved data                                                                                   | Long-term history, trends, lookbacks, benchmarks and recovery within source retention          |

Give both tiers the same visual quality. Offer one upgrade prompt after a useful answer. Build a
server-side free response with daily aggregates and at most one explicitly allowlisted public work
summary. Never serialize paid lists, participant identities, private queues, detailed review tokens
or evidence URLs to free clients. Validate plan, owner and active profile again on every detail
read, export and mutation. Owner export of retained data remains available after downgrade.
Subscription changes must invalidate cached responses.

## The dashboard

### Screen order

At a glance, the creator sees the account result, a reason and a way to verify it. Scrolling reveals
the content and publishing decisions. The following is the desktop layout when all sections have
evidence. The sections describe a reading order, not ten equally prominent cards.

```text
Analytics / Overview                Profile · Local dates · Compare · Goal
Posts          Interactions          Reposts             Sats received
               Reactions · Replies   Share of total      Zap receipts
┌──────────────────────────────┬────────────────────────────────────────┐
│ What changed and why it      │ Engagement over time                  │
│ matters · one evidence action│ Metric · comparison · selected day     │
└──────────────────────────────┴────────────────────────────────────────┘
Top Content                         Ranked by · Format · Source · Queue
[1  Preview and results]   [2  Preview and results]   [3  Preview and results]
Content Opportunities                Queue performance
Candidate · reason · next step       Queue · output · median · remaining
Audience · Support                   Publishing patterns
Coverage · source · last check       History and corrections
```

1. **Performance.** Show posts published, interactions, reposts and sats. Show reactions, direct
   replies and receipt count as directly labeled values beside their parent metrics. Show reposts as
   a share of interactions when the denominator is known and positive. Each metric selects its
   trend. Show absolute change first and the relative change when valid. Keep the profile, period,
   timezone, comparison and goal together. Apply each date selection once.
2. **Personalized insight.** Give the strongest supported result a sentence, a denominator and one
   action. Put the calculation, sample, exclusions, source, check time and selection reason under
   “Why this?”. A dismissal has Undo. Show at most two further findings about distinct decisions in
   their relevant sections. Keep live delivery issues separate from the review.
3. **Engagement over time.** Default to interactions or the lead metric. Keep the individual series
   selectable, including reposts. Use an aligned previous-period trace with its own label. When
   comparing unlike units such as replies and sats, show aligned plots with separate scales.
   Selecting a day reveals exact values and paid contributors without changing the report period.
   Offer “Filter to this day” explicitly and provide a text summary and values table.
4. **Top Content.** Give the ranking a full-width gallery immediately below the trend. Its first row
   must explain who led the selected metric even if the insight focused on a different topic. When a
   share stands out, mark it on the activity chart and open its timeline from the work.
5. **Content Opportunities.** Present one ready action first. Expose why it is timely and where it
   could fit. Omit empty suggestion rows when there is no suitable content.
6. **Queue performance.** Compare results and remaining inventory together. An account with one
   queue sees its own trend. An account without queues gets more space for content.
7. **Audience.** Show indexed follower movement, distinct participating accounts and returning
   participation. Surface one finding about regular contributors, a follower activity window or what
   happened after a share. Open the matching evidence with the period preserved.
8. **Support.** Show receipts, sats, largest gift share and supporter breadth. Separate anonymous
   support and profile receipts from attributable post results.
9. **Publishing patterns.** Surface a supported format, topic or timing comparison and a measurable
   publishing experiment. Suppress unsupported findings.
10. **Data coverage.** Keep a short status near the dates. Put source details, archived gaps,
    corrections, history and recovery at the end. Explain missing metrics where they occur.

The first six sections form 2.0. Coverage appears from the first increment. Reuse existing Audience,
Support and Publishing details throughout, then integrate their richer summaries in the subsequent
releases. Preserve seven destinations by placing Top Content and Opportunities inside Content, and
queue analysis inside Publishing.

### Visual direction and navigation

- **Desktop.** Inside the existing shell, use a 12-column grid, a compact header and a single row of
  aligned numbers. Give the finding five columns and the trend seven. Use three equal columns for
  content, then five for opportunities and seven for queues. Keep the headline, context and action
  within the first viewport at 1280 × 800. Remove the second row of links to sections already in
  navigation.
- **Phone.** Use a labeled section menu showing the current section and all seven choices in one
  list. At 390 × 844 put the period, compact two-by-two results and the lead with its action above
  the fold at default text size. On smaller or enlarged screens allow more vertical space. Stack the
  plots and work rows in reading order. Use compact thumbnail rows with the selected metric aligned
  right. Show queue names with one comparable result and next open slot. Expand a row for the full
  breakdown. Keep controls for sorting and filtering in a labeled sheet with a summary and Clear. If
  seven 44 px day targets cannot fit, use one labeled day picker plus the values table. No sideways
  page scrolling or hidden tabs.
- **Visual language.** Keep Kanit, the SFS purple accent, neutral surfaces and existing theme
  tokens. Use large tabular numbers, short captions and aligned columns. Use purple for the selected
  engagement series and primary action, amber for support. Label both directly. Use a dashed
  previous-period trace with a legend, explicit gaps for unknowns and a baseline mark for confirmed
  zero. Prefer whitespace and fine dividers to a separate box for every fact.
- **Recognizable work.** Resolve author-checked captions, article titles and allowed thumbnails
  through the existing preview path. Respect media settings and content warnings. Use a short
  format/date label for unavailable media. Apply the same rule to the destination heading, visible
  link and accessible name. Keep raw Blossom URLs and long IDs out of titles.
- **Navigation.** Preserve profile, local dates, selected review, goal, metric, day, queue, ranking,
  filters, selected pair and origin through links where applicable. Put shareable, non-sensitive
  filters in the URL. Keep scroll position and the originating focus target in navigation state. On
  forward navigation focus the destination heading after it renders. On Back restore the initiating
  control and scroll. Avoid moving focus for in-place updates. Announce changed values in a concise
  live region.

### Design acceptance

Before coding each surface, prepare realistic layouts at 390 and 1280 px for a busy account, an
image-only creator and a sparse week. Include light and dark themes, a long article title, missing
thumbnails and a corrected total. Check 320 px reflow, 200% text, keyboard order, reduced motion,
visible focus, contrast and minimum 44 px touch targets. Place the updated view beside the
production version using the same account and dates. Remove any panel that merely repeats another
panel or acts as a directory.

Run two checks on every design review. Hide all the links and ask what a creator can learn from the
remaining screen. Then put Conversations next to Overview. Even when the same post appears on both,
Overview should explain its share of account activity and how other outcomes compare. Conversations
should show the branch, who replied and what needs attention.

## Engagement and time periods

Answer three different questions with explicit time labels. **Received during** counts interactions
by their event time, including on older work. **Published during** groups the creator's output by
publication time. **First 24 hours** follows each eligible publication for a full day, even across a
report boundary. Keep lifetime counters separately labeled. Never divide all activity received in a
week by the number of posts published that week.

### Metric definitions

- **Posts published.** Count unique authored original notes, quote posts and first article
  publications from every indexed client. Separate replies, native reposts and article edits.
  Deduplicate cross-relay copies. A genuinely republished work is a new post with a reuse label.
- **Interactions.** Count distinct events across reactions, direct replies and native reposts on
  eligible authored work. Show all three components. Include custom and negative reactions with
  their meaning visible in detail. Keep quotes separate because one event can also be a reply. Keep
  receipts and sats in Support. Document self-action, deletion and moderation rules in the shared
  measurement dictionary. Require the same author, target scope, bounds, policy and consistent
  cutoff before combining series. Where families can overlap, use the event union.
- **Distribution.** Report native reposts and quotes independently, with exact contributors when
  available. Keep a creator's own scheduled reuse separate from reposts received. Relay sightings
  describe distribution infrastructure. Impressions, reader reach and per-view engagement rates
  remain unsupported.
- **People.** Count distinct eligible external public keys across the selected interaction types and
  whole interval. Label the unit “accounts”. If only repliers are known, label them “replying
  accounts”. Indexed follower change needs dated observations at both ends.
- **Support.** Count inbound receipts and sum the corresponding amounts once. Include anonymous zaps
  in totals. Break out profile, exact work, address-only and unknown targets. Show the unattributed
  remainder alongside a work ranking.
- **Typical performance.** Use the median of per-post results at the same completed age, with
  measured zeros included. Offer the mean and total with sample size in detail. Exclude missing,
  provisional and immature checkpoints with reasons. A comparison needs at least ten eligible posts
  per group, the same format, age and definition, and no material collection gap. Show raw results
  for small samples without declaring a winner.

### Time controls

Start with the latest completed Monday-to-Sunday week in the creator's timezone. Paid creators can
open earlier saved weeks. Add rolling 7 and 30 completed days in 2.1, then 90 days, year, custom and
all saved history in 2.3. **Today** is a separately labeled provisional view once intraday
collection exists. Compare a partial day only to an equal elapsed interval. Use the immediately
preceding equal number of local days by default. Label exact dates and timezone, including
daylight-saving transitions. All history starts at the first saved observation.

Show a relative change only for comparable, covered periods with a positive baseline. From zero,
show the absolute change. For partial coverage show observed values, the measured dates and gaps. Do
not interpolate. If one family is missing, keep the others visible and withhold the composite. Only
enable a ranking, comparison or filter where the requested scope can be reconstructed.

## Top Content

**The ranking is a permanent destination within Content and a working section of Overview.** A
creator should recognize the work before reading the figures.

- Show the first three eligible posts on paid Overview with a thumbnail or article cover, caption,
  rank, date, format, source or queue, selected value and the other core counts. Reveal the typical
  range only for a comparable age. Keep a full ranked list, search and pagination in Content.
  Respect content warnings, blocked media and deleted work.
- Rank by interactions, reactions, direct replies, reposts, zaps or sats in 2.0. Add quotes, unique
  participants and performance versus usual when their measurements are ready. The default is
  interactions. If unavailable, label the available metric used. Selecting a metric updates the
  trend and matching ranking. Preserve an explicit ranking choice when viewing an unrelated metric
  such as account follower count.
- Default to **Received during**. Allow **Published during** with a completed 24-hour or seven-day
  checkpoint and a separate **Lifetime** view. Name the basis over the list and on both sides of a
  comparison. Never mix a lifetime sort with period values.
- Filter by date, format, client/source when known, SFS queue, and original or recycled status.
  Apply ownership, visibility and filters before ranking across the full eligible set. Give ties the
  same rank, with publication time and stable ID for display order. Show excluded counts. When the
  full scope is unavailable, label a limited sample as “Recorded examples” and omit ordinal ranks.
  No invented winner from an empty or truncated page.
- Select two works to compare their interaction mix, reposts, support, timing and relation to the
  creator's usual results. Drill into the exact replies, quotes, receipts or history. Support “Draft
  follow-up” and eligible “Recycle as draft”. Preserve selection on return.

In 2.1 add **Breakout** and **Below usual** cuts using the upper and lower quartiles and a minimum
meaningful gap from the same-format median. **Evergreen** needs activity in at least three of four
covered weeks after the initial week. **Resurfacing** needs new activity after a covered quiet
interval. Display actual dates, sample and exclusions. These views answer different questions from
highest absolute totals.

## Audience activity and share impact

The three questions below belong together. A creator may discover a good time to publish, see who
shared the post, then find out whether the people who joined the discussion came back. Keep the
evidence for each step visible. The same account appearing in sequence does not establish how that
account discovered the creator.

Free creators get an aggregate participation observation when available. Paid creators get Top
Accounts, follower activity windows, individual share timelines and comparisons. A qualifying
finding can lead Overview. Keep the detailed views in Audience, Content and Publishing.

### Top Accounts

**Who regularly contributes to my work, and where should I rejoin the conversation?** Start in 2.0
with public direct replies under **Top repliers**. Widen the label only as more event families
qualify. In the saved Riga week, 7 of the 87 observed replying accounts replied to multiple posts
across multiple days. This describes repeat activity within one week. A claim about returning from
an earlier week requires a covered lookback.

- Show up to three avatar rows alongside the aggregate finding in Audience. Each row has a public
  display name, distinct posts, active days, interaction mix and most recent relevant contribution.
  Open the exact conversations, quotes or posts. Preserve the active filter on Back.
- Default to **Regular participants** ordered by distinct works, then active days, then recency.
  Require at least two works and two days for this label. A second sort, **Most replies**, also
  credits sustained discussion on a single thread. Provide separate sorts for reactions, native
  reposts, quotes and attributable support.
- For **People who share your work**, show distinct posts shared, directly linked discussion and how
  often the account shared again. Do not rank accounts by their follower count or by an inferred
  number of followers they brought the creator.
- Add **First observed**, **Returning** and **Across series** with an explicit lookback. Compare
  which topics bring participants back. For **After the conversation**, start with distinct accounts
  that replied to a quote. How many interacted with a different post by the original creator in the
  next seven days? Measure from each account's first qualifying reply and require the full follow-up
  window. Show the eligible base, exclusions and small-group suppression.
- Compute across the entire eligible set before pagination. Deduplicate events by ID and
  participants by public key. Respect mutes, blocks, visibility, deletions and moderation. Exclude
  self-actions, private activity and anonymous support from attribution. Only return eligible public
  rows on the owner-authorized detail request. Do not expose inferred individual browsing, follower
  histories or activity schedules.

### Follower activity windows

**When are my followers publicly active, and am I publishing then?** Show a weekday-by-hour heatmap
in the creator's timezone. On mobile offer the strongest windows as a ranked list with an accessible
table. Align three independent views and explain their units.

| View                | Measure                                                                                                                        | Decision                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Followers active    | Distinct indexed follower accounts publicly posting, replying, quoting, reacting or reposting anywhere in the measured network | Identify a window worth testing             |
| Engagement received | Events targeting the creator's work, including from non-followers                                                              | See when responses arrived                  |
| My schedule         | Publication times, eligible queues and comparable first-day results                                                            | Preview an available slot and test a change |

Use the last four completed local weeks by default. Take a dated snapshot of indexed followers. For
a retrospective first version label it **Current indexed followers active over the last 28 days**.
Save the observation as measured. Historical membership needs a snapshot from the relevant period.
Avoid reclassifying past participants using today's follower list.

Count an account once per dated hour regardless of volume. For each recurring weekday and hour show
the median distinct active accounts over covered occurrences, the number of dates measured and the
follower base. Keep zeros, gaps and suppressed cells distinct. Use exact local boundaries through
daylight saving. Coarsen sparse hours into broader windows by recomputing distinct accounts across
each window.

Propose a slot only with at least three covered occurrences, adequate cohort size and recurring
activity above the creator's usual levels. Show sample size and the nearest compatible opening. If
there is no clear peak, say so. Public activity cannot measure silent reading, app presence,
impressions or a guaranteed best time. Offer a reversible experiment on comparable posts, then
compare completed first-day results.

### Repost and quote impact

**What happened after someone shared my post?** Open a timeline on the selected work. Show the
original, native reposts and quotes as distinct events with source accounts and timestamps.
Selecting a marker reveals the following three layers at 1, 6 and 24 hours. Use 24 hours as the
default completed comparison. Keep shorter windows exploratory.

1. **On the share.** Count replies, reactions, further shares and receipts explicitly referencing
   the quote or repost. Show the branch. Keep these events out of totals for the original. For a
   native repost with no direct references, the downstream path may be unknown.
2. **On the original.** Show new interactions and distinct accounts on the original after the share,
   excluding the triggering event. Compare with the creator's usual response over the same span at
   the same post age. A before-and-after chart alone can mistake ordinary early activity or an
   already rising post for a share effect.
3. **On the account.** Show newly observed follow gains in the window separately from net follower
   change. Where supported, show the aggregate number of accounts that interacted directly with the
   share and subsequently appeared as new follows. Require prior non-following evidence and reliable
   ordering for that sequence. Use “followed after” language. Neither the gain nor the overlap
   reveals the referral source.

**Illustrative result.** A quote received 12 replies. Over the next 24 hours the original received
38 interactions, compared with a median of 14 and an upper quartile of 21 across 16 comparable
posts. Eight new follows were recorded account-wide during that window. The creator can verify the
replies, inspect the unusually active original and review the gains. There is no defensible claim
that the quote caused 24 extra interactions or eight follows.

For an **Unusual activity after sharing** finding, require at least ten covered same-creator,
same-format comparison posts with a similar pre-share pace, matched age and no comparable share in
the measured interval. Use non-overlapping event windows. Require a result above the upper quartile
and at least ten interactions above the median. Show the range, exclusions and baseline. If the
necessary pre-share history or comparison set is missing, show the timeline alone.

Assess follower gains separately against at least ten covered, non-overlapping 24-hour windows for
this account with similar posting volume, starting local hour and weekday or weekend status. Require
gains above the upper quartile and at least five above the median to highlight an unusual day. These
thresholds are proposed product rules. They do not establish statistical significance. Allow the
chart to show ordinary outcomes too. Flag other posts, campaigns and overlapping shares. Group
overlaps into one episode, count each event or gain once and withhold individual credit. Never sum
overlapping outcomes across sharers.

## Queue performance

**Make the comparison answer where to invest the next publishing slot.** Keep detailed evidence
under Publishing. A creator can select a queue from Overview, open the exact posts responsible for a
result and return to the same comparison.

| Lens        | Overview                                                               | Queue detail                                                                                              |
| ----------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Output      | Published posts and measured sample                                    | Due, published, held, late, failed and untracked items with actual dates                                  |
| Response    | Median first-day interactions or selected metric per post, plus change | Totals, median, middle half, means, reactions, replies, reposts, receipts and sats at 1, 24 and 168 hours |
| Inventory   | Ready items and next unfilled slot in local time                       | Occupied slots, estimated depletion date, held items, pauses and the schedule editor                      |
| Reliability | On-time publications out of due slots                                  | Late and failed jobs, missing timestamps, relay acknowledgements and subsequent sightings                 |
| Strategy    | Strongest supported comparison                                         | Best and below-usual posts, original versus reused, format mix, frequency, weekday and local hour         |

- Attribute a post to its private queue ID **at publication** in SFS. Save membership and reuse
  lineage prospectively. Preserve the historical label through renames and deletion. Label earlier
  inferred assignments separately. Group unqueued, unknown and external posts explicitly. Keep the
  queue ID and schedule out of public NostrMash requests.
- For performance, start with published original notes with confirmed 24-hour checkpoints. Compare
  like formats and horizons. Include recycled copies as labeled publications and show an
  originals-only control. Group linked copies in sensitivity checks so one repeated hit cannot drive
  a recommendation. Show both volume and typical performance. Never award the busiest queue the best
  performance by default.
- Compare a queue to its own previous equal period and comparable queues in the same period. For
  sparse weeks, offer an explicit 30-day view when available. No silent widening. Show the
  numerator, eligible denominator, missing checkpoints and typical range. Withhold a lead for
  unbalanced coverage or differing format mix. With one queue, compare against its own past.
- Measure reliability by due slot with the existing 15-minute allowance. Inventory is a **live**
  forecast from enabled schedules and actual occupied slots, separate from a past week's outcomes.
  Use the scheduler's timezone and exception rules. Hide depletion estimates for paused or irregular
  schedules when the next slot cannot be established.
- In 2.1 compare original and recycled results within each queue. In 2.3 test one frequency or
  timing change at a time. Show the chosen metric, baseline, sample and review date before opening
  the schedule editor. A difference between queues is descriptive evidence.

## Content Opportunities

Start with **Ready to recycle**, **Draft a follow-up** and **Rest this content**. Put one actionable
recommendation on Overview when qualified, with up to two alternatives. Each shows a recognizable
preview, supporting result, comparable baseline, age, last known reuse, any past reuse results,
proposed queue or slot if applicable and the reason it is timely.

### Eligibility and prioritization

1. Combine NostrMash candidates, renewed activity and SFS's paid checkpoint archive. Group original
   and subsequent copies by source lineage. Verify ownership, visibility, content warnings, deletion
   state and media availability. Never treat missing reuse history as proof that a post was never
   reused.
2. **Ready to recycle** requires a published, currently recyclable SFS source, no pending copy and a
   proposed minimum of 30 days since original publication or the latest known reuse, whichever is
   later. Respect longer user settings. Apply the breakout threshold below to the original's
   completed result or require sustained activity across three of four covered later weeks. Check
   the entire lineage for active drafts, scheduled, queued and held copies. Exclude recent native
   reposts by the creator where known. Route uncertain cases to manual review.
3. **Draft a follow-up** suits a strong conversation, an active quote or a timely topic. A public
   post from another client can inspire a linked draft. Offer direct recycling only where an
   eligible SFS record exists. **Rest this content** suppresses recycling when two consecutive
   covered reuses each decline against the prior edition and the latest is below the creator's usual
   range. Show the series so the creator can inspect it.
4. Rank by goal fit, verified performance against comparable peers, renewed interest, then time
   since last use. Break ties with stable source ID. Show at most one suggestion from a lineage.
   Suggest a compatible active queue with an open slot and relevant prior performance. Leave the
   choice to the creator when evidence is weak. Never fill space with weak candidates.
5. Add **Evergreen**, **Rising again**, **Untapped potential** and **Seasonal** in later releases.
   Use covered activity across weeks, a verified return, above-usual key results despite modest
   totals, or a comparable prior seasonal window respectively. Require saved history for seasonal
   claims. A trending hashtag can inspire a draft with its measured scope, never a forecast.

The current 30-day public candidate window is useful for follow-ups. For the proposed 30-day reuse
interval, the primary source is SFS's older, still-eligible inventory joined to archived
checkpoints. Test this with a completely empty NostrMash candidate response. A newly upgraded
creator without qualifying archive data can still inspect their recyclable posts manually.

### From suggestion to measured result

- **Recycle as draft**, **Edit a copy**, **Add to queue** and **Draft follow-up** open the relevant
  existing flow. Previewing a suggestion has no side effects. Confirm the selected queue and slot
  before scheduling. Recheck access, capacity, source, lineage and slot availability at write time.
  Use an idempotent operation and return the existing draft or a clear conflict on retries. No
  automatic publication or schedule edits.
- **Snooze** hides a lineage until the selected date. **Dismiss** hides its recommendation with
  Undo. Persist these choices per profile and enforce them in both Overview and Content.
- Save the reason, source, rule version, goal metric, queue, comparison basis and intended horizon
  with the linked draft. Distinguish viewed, drafted, scheduled, published, cancelled and measured.
  A draft alone is never a successful reuse. At the completed checkpoint show the result beside the
  source and eligible same-format peers at that age. Count missing outcomes separately. Use the
  observed results to refine suggestions without claiming causality.

## How to choose the lead

Choose one finding per active profile and period. Default to **Weekly highlights**. Preserve
**Conversations** and **Support** preferences. Offer **Grow distribution**, **Plan content** and
**Improve publishing** as the relevant 2.0 increments ship. Add **Grow participation** with the
returning-account data. Changing the goal reranks insights without changing the report totals.

### Candidate rules

These are proposed defaults to test against real accounts. Compute over the full eligible set before
pagination. Public activity and live scheduling have separate timestamps.

| Candidate                             | Minimum evidence                                                                                                                                                                                                                                                                      | Action                             |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Engagement changed                    | Two comparable periods, at least 25% change and an absolute gap of 10 interactions or reactions, 5 reposts, quotes or replies, or 3 receipts. From zero use only the absolute floor.                                                                                                  | Compare periods and contributors   |
| Breakout work                         | Covered 24-hour result above the upper quartile of at least ten earlier same-format originals from the preceding 90 days. Require at least 10 interactions or reactions, 3 replies or reposts, or 2 receipts above the median. Apply the symmetric lower rule for below-usual detail. | Inspect peers or draft a follow-up |
| Queues differ                         | Two comparable groups of at least ten posts each, fully measured at the same age. Require a median difference of at least 25% and the corresponding absolute floor for breakout work. Check that the direction holds after grouping copies.                                           | Inspect both queues                |
| An upcoming slot has a suitable post  | Verified empty slot on an active schedule within seven days and an eligible reusable work that fits the queue. Show the planned date and last known use.                                                                                                                              | Review the copy and slot           |
| Different works lead replies and sats | At least 10 direct replies, 3 receipts and different unique leaders. Require at least 25% of replies for one work and 15% of account sats for the other.                                                                                                                              | Compare works                      |
| Different peak days                   | Two distinct unique peaks with at least 35% of their respective weekly totals. Require at least 10 replies and 3 receipts for the reply and support example.                                                                                                                          | Inspect both days                  |
| Concentration                         | One work has at least a third of 10 or more reactions, replies or reposts, or one receipt has at least half the sats across 3 or more receipts. Show the remainder.                                                                                                                   | Inspect contributors               |
| Earlier work is active                | A verified new reply or quote to earlier work. Require a covered quiet interval before saying it returned after inactivity.                                                                                                                                                           | Open the active branch             |
| Participation carried over            | Distinct public accounts intersected with a comparable 1, 2 or 4 week lookback. Require attribution and cohort privacy checks.                                                                                                                                                        | Inspect the series                 |
| Regular contributors                  | At least five eligible public accounts engaged across two or more works on at least two days each. Show the eligible base and suppress small complements.                                                                                                                             | Inspect Top Accounts               |
| Unusual activity after sharing        | Apply the covered 24-hour comparison and overlap rules in Repost and quote impact. State the observed difference and sample.                                                                                                                                                          | Open the share timeline            |
| Follower activity window              | At least three covered occurrences above the median across comparable local slots, privacy checks passed and a compatible slot available.                                                                                                                                             | Preview a timing experiment        |

For a queue comparison use the lower positive median as the percentage denominator. When that median
is zero, use the absolute gap only. Name a contributor to a change only with its values in both
periods and a reconciled total. Explain offsetting gains and losses if the contributor exceeds the
net change. Avoid language that attributes causation to an hour, format or queue.

### Selection, fallback and replay

1. **Filter first.** Reject stale, hidden, mismatched, truncated, unauthorized or unverifiable
   claims. Apply the same coverage, identity, timezone, revision and comparison rules used in
   detail. Observed positive values can support a qualified within-period observation if the
   selected data reconciles. A complete extraction of recorded events can identify a leader among
   those records even when relay coverage is unconfirmed. Absence and historical change require
   confirmed coverage. A tie gets shared-lead wording.
2. **Match the decision.** Distribution favors reposts, quotes and their contributors. Conversations
   favors reply changes, active branches and discussion concentration. Support favors receipt
   changes, sats and gift concentration. Plan content favors reuse and breakout candidates. Improve
   publishing favors queues and inventory. Participation favors returning accounts. Cross-metric
   findings qualify for either relevant goal. Keep delivery failures visible as separate operational
   issues even when another finding leads. A verified share episode qualifies for distribution, a
   recurring follower window with an open slot for publishing and regular participation for audience
   growth. Keep identity rankings in Audience. Promote the aggregate finding.
3. **Order the eligible pool.** Prefer an explicit goal match. For highlights, consider all. Prefer
   a verified change with an identified contributor, then other verified changes, then an actionable
   queue, breakout, reuse, share or timing comparison, then relationships across metrics, then
   concentration. Within a class prefer stronger coverage, then larger change relative to the
   applicable absolute floor, then the table order and stable ID. A candidate without a numerical
   threshold gets no magnitude bonus. Never compare raw sats to reply counts.
4. **Avoid repetition.** Collapse explanations of the same spike or work. For equally strong
   alternatives prefer a new subject over last week's unchanged finding. When the goal has no
   suitable evidence, label a general highlight clearly. If none qualifies show totals and a
   meaningful measured day. A quiet week can end without a recommendation. Live scheduling
   suggestions appear only on the latest review, with verified current inventory.
5. **Keep the decision reproducible.** Save the rule version, goal, eligibility reasons, winner,
   runner-up, input revisions, period and evidence references. Render claim and chart from the same
   measurements. Preserve version 1 replay and legacy hides. Expire identifying references with the
   evidence. A correction produces a dated revision and recomputes all dependent claims together.
   Recheck live actions instead of replaying obsolete suggestions.

### Expected decisions

- In the synthetic example the attributed repost change wins for distribution. A Plan content goal
  can lead with Light Trails. Filling the slot removes that candidate immediately. A duplicate copy
  in another queue also disqualifies it.
- In the real week the work comparison wins for paid highlights. Free creators can see the different
  peak days. Prior-week growth is ineligible. A “36 of 40 appeared only here” finding is also
  ineligible because its complement is four accounts and coverage cannot prove absence.
- Remove support and the real week can still explain reply concentration. Tie the top two works on
  sats and the split-leader claim must disappear. Truncate replies and suppress reply rankings while
  retaining usable support data. Supply a fully covered earlier week with a qualifying attributed
  change and verify that it moves ahead of the split leaders.
- Replay the same public action across relays and add 100 reactions from one follower in an hour.
  That follower contributes one active account for the hour. A non-follower replying to the creator
  affects engagement received only. Verify small cells remain suppressed after filtering.
- Add a second share to the illustrative quote window. Keep explicit replies on their own branches,
  group the spike on the original and count the eight account gains once. Rewrite an unchanged
  contact list, add a late first import and remove earlier membership evidence. No new attributed
  follower or individually credited share should result.

## The rest of the product

Each detail view owns a decision and shows the evidence required to act. Preserve deep URLs and
return to the originating selection. The new Overview replaces the duplicate section directory.

| Destination   | Detail experience                                                                                                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content       | Full rankings, gallery, repost and quote timelines, reaction types, posts by age, polls, public bookmarks, topics and Opportunities. Compare two works, draft or recycle with attribution.          |
| Conversations | Active branches, mentions and quotes. Show the path, people and latest activity. Open the exact reply. Label lifetime thread depth separately from direct replies received this week.               |
| Audience      | Top Accounts, follower activity windows, indexed gains and net movement, recurring participants and series. Show contributing public activity and the measured lookback.                            |
| Support       | Receipts and sats by target, largest-gift share, breadth, repeat public supporters and goal progress. Include anonymous receipts and reconcile to the account total.                                |
| Publishing    | Queue results, cadence, inventory, delivery and schedule experiments. Distinguish acknowledgement at publication from later public relay sightings. Link failures to the existing editor or report. |
| History       | Covered, partial and missing periods, revisions, post checkpoints, recommendation outcomes, 4–52 week trends and 30/90/365-day follower views. Preserve owner export, recovery and clear controls.  |

### Discover patterns without overstating them

Compare the creator's own images, text, links, video, articles and polls. Separate reply, native
repost and original formats. Give each format its typical first-day result, posts measured and most
informative examples. Use explicit hashtags or supported topic metadata. Disclose overlapping tags
so topic totals cannot be mistaken for an account sum. Show relevant rising hashtags beside the
creator's prior posts on the subject and label the network's sample and time basis.

Keep **When people interacted** separate from **When I published**. The first is a calendar of
observed activity. The second compares posts at the same age across local publication slots. Offer a
timing or frequency experiment only when comparable samples exist. Record one intended change and
its review horizon. Show incomplete or conflicting results as such. Avoid optimizing for a single
viral post by showing medians, the middle half and sensitivity to the largest result.

## Measurement and storage

### Existing capability and required work

| Area          | Reuse today                                                                                                                                                                                                                                                                                      | Change required for 2.0                                                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account       | [Weekly loader](../app/features/analytics/weekly-review.server.ts), [weekly calculations](../app/features/analytics/weekly-review.ts), [comparison checks](../app/features/analytics/weekly-trends.ts) and [daily engagement](../app/features/analytics/engagement-calendar.server.ts)           | Add a coherent, bounded multi-metric summary, including output and aligned series. Capture a minimal basic summary for free. The current weekly contract covers replies and support. Paid calendar collection alone cannot fill the free response. |
| Rankings      | [Catalog and queue filters](../app/features/analytics/data/content-catalog.server.ts), [previews](../app/features/analytics/content-preview.server.ts), NostrMash weighted top notes and daily contributors                                                                                      | Add exact period aggregation and ordering over all eligible works. Lifetime catalog counters, a weighted top list and the calendar's eight examples per selected day cannot establish a weekly winner.                                             |
| Queues        | [Delivery](../app/features/analytics/data/publishing-analytics.server.ts), [saved history](../app/features/analytics/data/publishing-history.server.ts), [same-queue peers](../app/features/analytics/data/queue-cohort.server.ts) and [age benchmarks](../app/features/analytics/milestones.ts) | Join queue membership at publication with measured checkpoints. Compute across queues before pagination. The existing per-note comparison considers up to 300 prior notes. Add live inventory from the scheduler.                                  |
| Opportunities | [Candidate query](../app/features/analytics/content-ideas.server.ts), [follow-up links](../app/features/analytics/content-insights.server.ts) and [recycling action](../app/features/posts/publishing/use-cases/recycle-post.use-case.server.ts)                                                 | The current request takes up to eight notes aged 7–30 days. A 30-day cooldown needs an independent archive search. Combine verified saved sources with recent signals, lineage checks, outcome capture and per-profile preferences.                |
| History       | [Existing archive models](../prisma/schema.prisma)                                                                                                                                                                                                                                               | Add versioned numeric work-by-day measurements, scope and completeness metadata, queue-at-publication facts, recommendation decisions and outcomes. Keep private planning data in SFS.                                                             |

### Additional NostrMash measurements for Audience

- **Activity.** The current
  [SFS pattern loader](../app/features/analytics/content-patterns.server.ts) reads NostrMash's UTC
  `activity-windows` for engagement received. Add a separate aggregate query joining a pinned
  follower set to dated public activity by author. Reuse indexed author-hour data where it covers
  the requested event kinds. Return local buckets, definition, cohort date, measured dates,
  denominator and coverage. Avoid a network request per follower.
- **Accounts.** Reuse [weekly reply evidence](../app/features/analytics/weekly-participation.ts) for
  Top repliers. Extend NostrMash with distinct work and active-day counts by public actor across
  reactions, replies, shares and publicly attributable receipts. Resolve profiles in one batch after
  ranking. Retain the source event ID, original work ID and relationship type for the evidence
  window. A notification can point to the original instead of the sharing event.
- **Sharing and follows.** Add a bounded share timeline with exact event links, ordered timestamps,
  coverage and comparable post-age windows. The
  [SFS follower archive](../app/features/analytics/data/follower-history.server.ts) records daily
  totals. Use NostrMash's `follower_gain_events` and prior contact-list state to measure gains.
  Never infer them from the timestamp of a rewritten contact list or a change in daily totals.
  Separate initial imports, late arrivals, repeated follows and corrections. Withhold sequences when
  earlier membership or ordering is unknown.
- **Retention.** Compute intersections in NostrMash while source events are available. Start
  collecting dated activity, hourly post history and follow gain aggregates in 2.0. Preserve paid
  aggregate windows and completed comparisons in SFS. Retain account-level evidence only within its
  permitted evidence window, at most 45 days in SFS. If source history expired, keep the historical
  overview and explain unavailable identities and timelines. Recompute corrections and enforce owner
  export, reset and deletion rules across these records.

### NostrMash and SmartFlowSocial responsibilities

1. **NostrMash measures public activity.** Extend the author analytics contract additively. Accept a
   public key, consecutive local-midnight Unix boundaries, definition version, allowed content
   scope, sort metric and cursor. Return measurement time, definition, relay scope, retention floor,
   revision, coverage by metric and day, aggregate values, unknown attribution and counts excluded.
   Give the free summary its own bounded projection. Extend quote and distinct-participation metrics
   only after event overlap and anonymous attribution are defined.
2. **Rank before limiting.** Return exact per-work contributions for the chosen period, including
   older work receiving new activity, plus revision-pinned pages for complete ingestion. Keep day
   buckets, statistics and visible work on one revision. Capture the full eligible set needed for
   private queue filters in SFS. If a revision changes mid-read, restart the affected capture and
   retain the last coherent result. Until complete, restrict claims to measured examples. A test
   winner ranked ninth every day must still be able to win the week.
3. **Bound high-volume reads.** The current weekly evidence cap is 1,000 rows per family. Return
   complete source aggregates independent of paginated evidence, with server-side distinct counts,
   per-day totals and top works. Mark truncated data clearly. Diagnose missing relay intervals and
   replay progress. Reconcile late events, edits, deletions and corrections.
4. **SFS serves the dashboard.** Start at the
   [Analytics route](../app/routes/dashboard.analytics.tsx). Read saved, profile-scoped results with
   background refresh. Send the first screen in one compact response, then load one bounded preview
   batch and lower sections as needed. Keep upstream fan-out off the page request. Cache by owner,
   active profile, entitlement, local bounds, scope, revision and filters. Page through exports and
   heavy details independently.
5. **Verify the contract together.** Keep producer and consumer examples beside the existing
   [weekly fixture](../tests/fixtures/analytics/weekly-v3.json) and
   [NostrMash API contract](https://github.com/nostrmash/nostrmash/blob/main/docs/openapi.yaml).
   Benchmark query cost, rows scanned, capture time and bytes per busy account before expanding.
   Track late or failed captures against the approaching source retention floor.

### Reconciliation and privacy

- Group direct replies by **parent event** for work performance and **root** for thread analysis.
  Associate receipts by exact target. Distinguish signed article revisions from address-directed
  activity. Validate authorship. Account totals must equal attributed work plus the labeled
  remainder for the same scope. Suppress named leaders when unresolved attribution could change the
  winner.
- Deduplicate by event ID. Never sum unique daily participants or average daily medians to
  reconstruct longer windows. Use distinct accounts over the full interval and compute medians from
  the eligible post observations. If that evidence has expired, show only retained measures.
- Keep raw participant lists server-side. Return only eligible public summaries to the authorized
  Top Accounts view. Suppress cohort splits with 1–4 accounts in either group, including values
  inferable from a complement. Enforce across charts, goal findings, exports and alternate views.
  Public reply counts on one work are direct observations. Whether those accounts also engaged
  elsewhere is a cohort split.
- Keep exact UTC bounds, end exclusive, original timezone and timestamps for each measurement.
  Historical queue membership and last known reuse dates are private. Raw schedules, participant
  identities and post text stay out of product telemetry.

### Trust, history and failure states

- Respect the reported source retention boundary, currently roughly a month. Preserve paid
  aggregates, dated observations and fixed-age checkpoints for the lifetime of the SFS account.
  Capture a sparse per-work daily series with a separate completeness record per day and metric. An
  absent row means zero only within an explicitly complete scope. Store numeric measurements and
  owner-scoped references needed for attribution. Avoid retaining raw reaction events, actor lists
  or copies of third-party content indefinitely. Expire detailed weekly evidence after 45 days.
  Older weeks use aggregate comparisons only where the stored scope permits them. Expired evidence
  gets an explicit explanation. Never recreate period values from lifetime totals.
- Roll out new fields additively. Backfill from compatible saved snapshots, then from the part of
  NostrMash's reported retention window that still exists. Reconcile rolling corrections before
  records expire. Persist the aggregate and its completeness marker together. Mark the first
  reliable date for each new measure. If the original is gone, retain permitted aggregate history
  and remove actionable previews and suggestions.
- Preserve access across linked profiles, expiry, downgrade and re-upgrade. Stop paid collection on
  downgrade. Include new data in owner export, history reset and deletion. Keep account locking and
  the reset boundary on concurrent refresh, replay and backfill. Legacy records without provenance
  remain usable as labeled observations.
- **Covered and quiet** shows measured zero. **Observed** shows recorded values and a coverage note
  with gaps for missing days. **New or pending** shows collection start, next known check and when
  the next review closes. **Limited** explains the missing scope. **Outage** keeps the last
  successful measurement with its age. **Corrected** shows what changed and when. A missing family
  never blanks the whole screen. If a creator published nothing, look for activity on older work and
  profile receipts.

## Delivery sequence

### Production status on December 13, 2026

Overview is live with basic weekly totals on free plans and paid metric switching, ranked content,
same-week post comparisons and queue analysis. Paid history reads up to 52 saved weeks and preserves
gaps. Publication-time queue membership, content suggestion preferences, and same-age follow-up
outcomes are deployed. Content performance adds Breakout and Below usual against saved, covered
first-day checkpoints. Evergreen and Resurfacing use saved activity, matched relay coverage and
exact local day boundaries. The 1-, 6- and 24-hour share timelines are live with a comparable
24-hour baseline when at least ten qualifying posts have verified coverage.

The signed-in Memes dashboard recorded 50 notes and 533 interactions for November 30–December 6 in
Europe/Riga, matching NostrMash’s 431 reactions, 100 direct replies and 2 native reposts. It
recorded 231 sats across 15 zap receipts and identified relay coverage as unconfirmed. The two
reference notes matched NostrMash, including 7 and 23 reactions. Overview and Content detail both
fit within 390 CSS pixels in a production browser viewport.

A real repost showed 0, 1 and 10 account-wide follow gains as the window grew from 1 to 6 and 24
hours. The original received zero later interactions in these windows. The comparison withheld its
baseline because no matching posts had verified coverage.

Queue opening forecasts, evidence-led weekly findings and the Grow distribution goal are live. The
live follower heatmap returned a labeled posting sample of 256 out of 2,159 indexed followers for
Memes. NostrMash measured posting for all 225 indexed followers of SmartFlowSocial without sampling.
Top Accounts requires a dedicated production service credential before activation.

The paid follower activity view preserves weekly aggregate observations with the original capture
date, sampling scope and coverage. It can reopen the observation after NostrMash expires the data.
For public quotes, the seven-day participation follow-up counts first-day repliers who later
interact with a different work. Its whole observation window needs verified coverage and small
groups stay withheld. Across-series comparisons measure which accounts replied to one hashtag during
the prior 14 days and to a different hashtag this week. Both periods need verified coverage and
dual-tagged notes are excluded. The 24-hour follow sequence checks signed contact-list evidence for
public participants after their first direct interaction with a share. It withholds ambiguous
ordering and small groups. Exact membership on each past activity date remains open. Recommendation
outcomes start with eligible suggestions deduplicated by profile, lineage and local week. The report
records views, post opens and attributed drafts with separate scheduled, published and covered
counts. Seasonal suggestions surface qualifying posts from a comparable four-week window one year
earlier, with saved first-day performance against same-format peers and the usual lineage checks.
Reuse suggestions also withhold a lineage with two consecutive repost declines and a latest edition
below its same-format lower quartile. The Content view shows the three covered editions. Follow-up
and reuse outcomes report draft starts, scheduling, publication, checkpoint coverage and same-format
comparisons against the original. The Publishing experiments increment records one timing or cadence
change and a covered, immutable baseline before the creator opens queue settings. The paid per-work
archive captures daily reactions, direct replies and native reposts from the weekly source. Content
detail uses the saved coverage to distinguish zero from omitted, expired and unconfirmed
measurements. The 95% timing target, field mobile percentiles, and native screen-reader completion
also remain open. The browser viewport checks confirm layout at one width. The last production
timing audit had usable timestamps for 28 of 71 eligible posts. All six newest posts in a later
Memes sample had timing and met the target, with 87–284 seconds from first index visibility to saved
counts. This check covers one profile. The production overview was also checked with the native form
and keyboard. Selecting Reposts and pressing Enter on December 5 showed its one recorded repost and
kept the weekly finding in place.

Release each increment directly to all eligible users. Start collecting work-by-day measurements,
queue assignments and reuse lineage early because lost history may be impossible to reconstruct.
Preserve existing features throughout. The version numbers below are proposed product milestones.

### Analytics 2.0

| Increment                 | Build and ship                                                                                                                                                                                                                                                                | Required acceptance test                                                                                                                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A · Performance           | Define the two reference fixtures and additive summary contract. Extend the basic and paid read paths, release the responsive results, insight, metric trends, day inspection, accessible section menu and return navigation. Add Top repliers from eligible weekly evidence. | Reconcile reactions and reposts, test zero zaps, verify provisional totals, preserve the useful partial week and reject paid access via a free request. Verify the seven repeat participants in the reference week. |
| B · Top Content           | Deliver full-period ranking and work ingestion, media previews, free public leader, paid gallery, scoped comparison and evidence navigation.                                                                                                                                  | Different posts win by interactions and reposts. Filtering changes the full ranking. A missed daily top-eight result, late correction, deleted event and shared lead all resolve correctly.                         |
| C · Queue performance     | Deliver the publication-time join, first-day comparison, live inventory, reliability and queue drill-down.                                                                                                                                                                    | Reconcile output, medians and exclusions. Verify no queue, one queue, sparse and busy queues, external posts, renamed queues, slots across daylight saving and paused schedules.                                    |
| D · Content Opportunities | Combine archive and live candidates. Deliver reasons, cooldowns, preview, draft and queue actions, preferences and first-day outcome tracking.                                                                                                                                | Recover the 63-day example, suppress recent and pending copies, resolve concurrent retries to one copy, preserve attribution after edits, and compare the completed outcome at the chosen age.                      |

Design both phone and desktop states before building each increment. Build contract and calculation
tests before the presentation. Instrument exposure, evidence and completion as each part ships.
Start B's NostrMash attribution and C's queue capture alongside A. D can rank archive candidates
while B and C mature. Release useful parts independently and mark a capability complete only when
its required journey works.

### Subsequent releases

| Release                        | Additions                                                                                                                                                                                                                        | Completion evidence                                                                                                                                                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1 · Content and distribution | Rolling 7/30 days, quotes, breakout and below-usual rankings, evergreen and renewed activity, topics and formats, original versus recycled by queue, active conversation branches, share timelines and directly linked responses | Verify exact quote attribution and overlap, creator-local windows, same-age peers, article revisions, posts from another client and performance across reuse generations. Separate the original, quote and overlapping reposts. |
| 2.2 · Audience and support     | Distinct engaging accounts, follower movement, returning participation, supporter breadth, receipts by target, series and participation goals, Top Accounts, follower activity heatmaps and follow gains after sharing           | Reconcile distinct counts against contributing event sets. Verify anonymous zaps, bounded lookbacks, missing coverage, privacy thresholds and corrections. Verify activity windows and suppress unsupported referral claims.    |
| 2.3 · History and optimization | Today where supported, long and custom periods, timing and frequency experiments, seasonal opportunities and longer-term recommendation outcomes                                                                                 | Verify an account beyond raw retention, equal elapsed time, older saved periods, sparse history, downgrade, restore, export, clear, outage and profile switching.                                                               |

For each release, verify CI, migrations where applicable and the source contract. Deploy any
NostrMash additions first. Promote SFS through `develop` to `main`, verify the webhook and exact
healthy revision, and repeat the signed-in journey on production. If a source capability fails, fall
back to the last compatible scope. Keep changes additive so a previous reader can be restored.

## How to judge the result

### Product and usability

Use the same tasks on the old and new designs. Proposed success thresholds are design goals. Record
actual successes, attempts and time by tier. Include real creators with quiet, media-heavy,
repost-heavy, conversation-heavy, zap-heavy and multi-client accounts, plus single-queue,
multi-queue and frequent recycling workflows. Use short observed sessions with consent during normal
rollout. Verify the following tasks with real accounts as each capability ships.

| Task                            | Evidence of success                                                                                                                                                                                            |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Find what grew                  | The creator distinguishes a repost increase from more posts published, identifies the time window and recognizes a coverage gap.                                                                               |
| Find the best post              | They switch between interactions and reposts, find the correct leaders and verify one beyond the first visible results.                                                                                        |
| Allocate the next slot          | They can tell which queue has better typical results even when another published more, then inspect the schedule. They withhold judgment for sparse data.                                                      |
| Reuse safely                    | They can explain the reason, last known use and destination, preview an eligible copy and recognize an already queued source. End research tasks at preview. Test real writes with controlled, owned fixtures. |
| Check a previous decision       | They find a measured follow-up and compare it to its original at the same age, or correctly explain why the outcome is unavailable.                                                                            |
| Pick a publishing window        | Distinguish follower activity from engagement received. Preview a slot without editing the schedule.                                                                                                           |
| Evaluate a share                | Identify what happened on the quote, on the original and to account follows. Explain why the source of the follows is unknown.                                                                                 |
| Recognize a regular participant | Find a public account that contributed across works and days, then open a relevant conversation.                                                                                                               |

- **Comprehension.** After ten seconds on Overview, at least 8 of 10 creators should identify the
  main result and its scope correctly, with no navigation. Ask what they would do and why.
- **Evidence.** At least 8 of 10 paid creators should reach the correct work, thread or receipt set
  within a minute without prompting. Free creators should identify the busiest measured day and
  distinguish a gap from zero. Report counts for each task separately.
- **Action.** Aim for at least 8 of 10 eligible creators per task to identify the right queue and
  reach an appropriate draft preview within one minute each. Measure the time to find a prior
  outcome separately. Any duplicate scheduled copy, unauthorized disclosure or incorrect winner is a
  release defect regardless of task averages.
- **Outcomes.** Report eligible recommendations, views, accepted drafts, scheduled copies, actual
  publications and covered results separately. Set the metric and horizon before action. Compare the
  distribution of completed results against source and peer baselines. Show the denominator and
  missing outcomes at each step. A positive comparison is descriptive because the creator chose
  which suggestions to act on.
- **Usefulness.** Track eligible reviews shown, evidence opens, completed comparisons, draft starts,
  completed follow-ups, hides, voluntary preference and next eligible weekly return. Deduplicate by
  account-week and rule, exclude operator tests, report sample sizes and distinguish missing
  feedback from rejection. Compare version 2 to the original ranking on a held-out set and collect
  optional paired choices with randomized display order when the two differ. Treat clicks and
  preferences as supporting evidence. Never optimize for clicks alone.
- **Decision quality.** Ask creators to name the post they would follow up on for a conversation
  goal and again for a support goal. Accept a different choice when the evidence supports it.
  Include a partial week where the correct answer is that a change cannot be established. Record
  mistaken conclusions and unnecessary steps. Revise the design if creators find the right numbers
  but draw the wrong conclusion.
- **Accessibility.** Verify the complete path with macOS VoiceOver and iPhone VoiceOver, including
  spoken heading, units, gaps, day selection, ranking changes, queue tables, draft preview, evidence
  arrival and return. Test both tiers, keyboard and zoom. Record device, browser, result and
  unresolved defects. Restore test settings.

### Production quality

At the Dec 13 audit, 71 eligible posts had counts, 28 had usable timing and all 28 met 15 minutes.
The other 43 lacked timing. The last check had no eligible post published after the collector
change, no mobile performance samples and no finding preferences. Both recent paid reviews had
unconfirmed coverage. These are starting observations. Production validation remains open.

- Verify **at least 95% within 15 minutes of first index visibility**. Report on-time, late, indexed
  overdue without a snapshot, still-open, unindexed and unknown separately. Break out posts
  published since the collector release. Report the numerator, denominator and timing coverage
  together. Investigate unknowns before declaring success.
- Verify mobile **p75 largest contentful paint under 2.5 seconds** and **p75 interaction to next
  paint under 200 ms**. Confirm that an eligible real signed-in mobile visit submits both metrics
  after an interaction and backgrounding. Trace ingestion, storage and reporting. Measure
  client-side navigation to usable Overview separately from document loads. Report field counts by
  metric and a separate controlled mobile benchmark. An empty sample stays unverified.
- Reconcile the
  [16:15 note](https://nostrmash.com/notes/2295685e016403cc876b6be2c9fd9187d9818640dfa4de6570ac235a169a397b)
  and
  [10:17 note](https://nostrmash.com/notes/0b55e105f4dfec7fb4d3371284a716e8874f2ab08d13c0a27a48cdfe6b992541)
  against matching NostrMash revisions and time bounds. Check weekly totals against events, charts,
  work rows and exports. Verify free and paid coverage separately. Maintain a regression set for
  daylight saving, missing data, source corrections, identity suppression and entitlement changes.

Review product outcomes, visual clarity, data quality and accessibility separately after each
release. Report observed results and unresolved checks alongside shipped capabilities.

## Related documentation

- [Original Analytics product and measurement plan](./analytics-product-plan.md)
- [Production runbook, retention rules and performance budget](./operations/analytics-weekly.md)
