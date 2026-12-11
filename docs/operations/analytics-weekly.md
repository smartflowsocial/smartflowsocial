# Weekly Analytics

Analytics is available to every signed-in account at `/dashboard/analytics`. Free accounts receive
weekly reply and zap aggregates. Active paid plans also receive findings, evidence, Audience, saved
reviews, and content history. SFS checks entitlements on the server.

## Deploy

1. Deploy NostrMash with the weekly analytics read. The API retention setting needs to match its
   worker. `ANALYTICS_WEEKLY_COVERAGE_START` can identify the verified start of indexed coverage.
   Without confirmed coverage, NostrMash returns positive observations and keeps empty weeks
   pending.
2. The default SFS Docker command applies Prisma migrations before starting the web and worker. For
   an overridden start command, apply the migrations before starting either process. Use the same
   `NOSTRMASH_BASE_URL` and optional API token for both processes.
3. Open Analytics under free and paid accounts. Verify the weekly totals, a paid evidence link, and
   an existing post-history link. Confirm a previously paid account can see the free overview after
   downgrade.

## Collection and troubleshooting

Opening Analytics schedules an account automatically and allows a short first lookup. The worker
checks due accounts every minute, with at most 16 accounts per pass and four requests at a time. It
refreshes active free accounts every six hours and paid accounts hourly when data is available.
Missing evidence is retried in 15 minutes. Accounts remain scheduled for 30 days after viewing
Analytics. The paid post collector continues on its configured interval.

NostrMash returns bounded evidence. The 1,000-row cap per family protects the query and response. A
family over that cap reports limited coverage. SFS stores aggregate weekly data for free accounts
and a paginated evidence revision for paid accounts. Older detailed revisions expire after 45 days.
The Audience week-over-week comparison requires two covered weeks. Anonymous and unattributed zap
receipts can contribute to indexed support totals. The amounts are sourced from signed Nostr
receipts.

Check the worker’s log for `Weekly analytics evidence unavailable` and query the weekly endpoint for
the exact public key and UTC bounds. Compare the returned coverage and revision with the review. For
post counts, compare with the canonical NostrMash note summary at a matching cutoff.
[Analytics plan](../analytics-product-plan.md)
