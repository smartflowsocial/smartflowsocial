# Fixed sat hosted billing rollout

This rollout uses the existing PlanPrice catalog. The new `priceSats` column is nullable for
historical and unknown rows. `Payment.amount` and `Subscription.amountSats` remain sats.
`Payment.fixedPrice` identifies the new contract. `Plan.price`, `PlanPrice.priceUsd` and the
historical USD amounts have their original meaning. Keep the migration and its guards in place after
roll forward or rollback.

## Before cutover

1. Rehearse on a copy or disposable equivalent. Apply all migrations to an empty database, seed only
   that disposable database, and run the checkout tests with stub wallets and BTCPay. Repeat from
   the previous release with paid-through, canceling, lifetime and pending payment fixtures.
2. Take a fresh production database backup using the approved backup destination. Check the
   execution timestamp, completion status and artifact availability. Check for settlements against
   the wallet and BTCPay for every pending subscription payment, including rows past the local
   expiry. An expired local timestamp alone cannot resolve a payment. Record unresolved payment IDs
   without exporting wallet credentials, invoices or preimages. Compare catalog overrides against
   the previous commercial migration and release configuration.
3. Review the report below. Unknown/custom rows retain the legacy value and cannot be purchased
   unless an explicit supported sat offer is approved and shipped. A known SKU gets the product
   price in the release matrix, even if its legacy USD amount was overridden. Never seed the hosted
   database. Existing invoices settle from their issued provider terms. Confirm Founder is marked as
   a lifetime grant and audit any historical Founder membership with a non-active status before
   release.

```sql
SELECT "planId", "billingCadence", "accessDurationMonths", "paymentMethod", "priceUsd", "isActive"
FROM "PlanPrice"
WHERE "priceUsd" IS NOT NULL AND "priceSats" IS NULL
ORDER BY 1, 2, 3, 4;
```

## Switch app, worker and landing

1. Publish the exact qualified app release. The ordinary automatic dispatch refuses this first
   cutover. Set `HOSTED_BILLING_PAUSED=true` for production runtime in Coolify without redeploying
   the old revision. Pause billing traffic and scheduled renewal triggers during the cutover. Drain
   and stop every old app and worker replica that can create a checkout or charge NWC, including
   independent cron callers and retry jobs. Keep a record of attempts already dispatched. An old
   binary can reach the provider before its database insert, so the database guard alone cannot
   prevent an orphan provider invoice. The production container supervises the web server and worker
   together and migrates on startup. The old worker clears its renewal timer on shutdown but can
   exit before a renewal finishes. Verify the renewal sweep is idle and the provider outcomes are
   known before stopping it.
2. Confirm no old containers are running, then dispatch `release-deploy.yml` on `main` with the
   published `release_id` and the exact `drained_billing_revision`. After verifying the drain, the
   workflow writes `HOSTED_BILLING_PAUSED=true` to the existing runtime variable and requires
   Coolify to acknowledge the update before it queues the deployment. The image applies the
   migration before starting web and worker. If the approved database job applies it first, the
   image sees it already applied. The migration writes the explicitly mapped sats and changes legacy
   auto-renewal to manual without changing paid-through dates or cancellation. Old processes cannot
   persist a new USD subscription invoice or restore the legacy auto-renewal mode. The fixed consent
   mode is deliberately distinct so an old worker does not select newly authorized subscriptions.
3. Start the new app and worker with `HOSTED_BILLING_PAUSED=true`. Restore payment status access and
   the BTCPay webhook. Reconcile open and in-flight payments and validate new images, catalog rows,
   settlement checks, Founder capacity and renewal consent before enabling new charges. Do not retry
   a submitted wallet payment while the owner wallet cannot establish its outcome.
4. Remove the pause on both app and worker, smoke review and settlement with the approved staging
   providers, then restore renewal schedules. A user can approve current renewal terms in billing
   settings or prepay through checkout. A wallet connection on its own does not authorize renewal.
5. Publish the static landing pages after the app supports the handoff. Compare the versioned export
   with the built landing using its `scripts/check-pricing.mjs`, and verify desktop and mobile
   sign-in-to-review links. Check Cloudflare page-load ingestion following the landing runbook.

## Rollback

1. Pause new charges on app and worker. Stop the billing worker or keep it on the new image in
   reconciliation-only mode. Leave verification and webhooks on the fixed-sat implementation for
   invoices that have already been issued. Keep the database, sat fields, paid-through records,
   provider invoice IDs, renewal claims and both migration guards.
2. If the rest of the app must roll back, keep paid checkout unavailable on the older image and keep
   its subscription renewal job disabled. Route payment verification and webhooks to the compatible
   release until all issued invoices have reconciled. Use the existing deployment and database
   backup procedures for any unrelated incident. Do not restore an older payment snapshot over
   accepted charges or rerun a wallet charge.
3. Resume from a corrected release after reconciliation. If billing stays paused, keep the current
   static prices unpublished or take checkout links offline as part of the release rollback.
