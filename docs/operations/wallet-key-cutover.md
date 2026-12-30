# Wallet key cutover and recovery

The maintenance build reads legacy AES-GCM wallet records and writes only the new account-bound
format. It leaves existing session cookies, unsigned drafts, schedules and financial records in
place. The normal application keeps its existing web and worker identities. This change separates
keys by purpose. Each workload still receives whatever secrets the deployment supplies.

## Prepare

1. Confirm production and staging have distinct runtime-only secrets. Keep the existing session
   secret throughout the first activation. Generate separate hexadecimal 32-byte values for
   `WALLET_ENCRYPTION_KEY` and `BROADCAST_UNSUBSCRIBE_SECRET` with `openssl rand -hex 32`. Put the
   values in protected runtime configuration, never a build argument. Preserve a controlled recovery
   copy.
2. Keep the pre-change release and an encrypted, independently recoverable database and queue backup
   with its matching configuration. Record the last confirmed publication, grants revoked after the
   snapshot, and outstanding invoice or payout outcomes. Do not copy the recovery identity to the
   backup bucket or put it in a build.
3. Rehearse on isolated synthetic data with outbound relays, payments, push and webhooks disabled.
   Production credential replacement, maintenance windows and cutover need owner authorization. An
   older image must stop using the database before the first new-format write.

## Apply and verify

- Install the compatible maintenance release with the new keys and the original session secret.
  Supply the same key configuration to web, worker and the migration command.
- Run `node build/migrate-wallet-encryption.js --apply` from the exact application image. For
  Compose use
  `docker compose -f docker-compose.self-host.yml run --rm --no-deps worker node build/migrate-wallet-encryption.js --apply`.
  The source equivalent is `pnpm exec tsx scripts/migrate-wallet-encryption.ts --apply`. The command
  does not start web or worker. It scans rows in bounded batches and replaces ciphertext only when
  it still matches the value read. Disabled connections are included.
- Inspect only aggregate counts. After interruption rerun with the same keys. Rerun if concurrent
  changes were reported. Investigate unreadable counts with protected configuration and backup
  metadata. Never print an individual credential. A disabled or unreadable wallet does not authorize
  new spending.
- Run the same command with `--verify` to authenticate every stored connection against its owner and
  current key. Require zero pending, changed and unreadable counts before changing the session key
  or retiring a reader. Check account access and verification on synthetic staging and recheck queue
  and billing continuity in production using normal health and state indicators. Carry existing
  uncertain outcomes to reconciliation.
- Before a separate session rotation preserve the old secret as `WALLET_LEGACY_SECRET` if restoring
  data that still needs it. For pending broadcast recipients keep the old derivation value in
  `BROADCAST_UNSUBSCRIBE_PREVIOUS_SECRET` until the pending campaign finishes or is explicitly
  replaced. Existing delivered links use a stored hash and keep working independently of the current
  derived key. Rotating the session secret invalidates existing cookies by design.

## Recover and retire

For another wallet-key rotation, put the former dedicated key in `WALLET_ENCRYPTION_PREVIOUS_KEY`
and install the new one. Repeat both commands. Maintain at most one previous online key. Restore
older archives in isolation using their matched key sets. Keep the worker, push, relays and
Lightning blocked until newer deletions, member removals, revocations, canceled schedules, relay
receipts and provider settlement are reconciled. Treat unresolved outcomes as held. Check which copy
has authority before enabling a single worker.

Rollback after a new-format write requires a compatible reader with both required keys. A pre-change
binary requires restoring its pre-change snapshot and separately reconciling intervening state.
Never point it at a mixed-format database. A missing key requires recovery from the independent key
backup or explicit wallet reconnection. Disconnection does not reverse a payment.

When all current ciphertext authenticates under the new key, there are no old writers, and prior
recovery materials are covered, set `WALLET_LEGACY_SECRET=disabled` in the active runtime. Remove
previous keys from runtime after verified rotation. Preserve offline recovery keys only for the
lifetime of backups that need them and remove the compatibility reader after the last supported
recovery path no longer uses format 2.

## Native platforms

Umbrel derives wallet and unsubscribe secrets from distinct stable device entropy labels. Restore
the matching device seed and data. StartOS adds wallet and unsubscribe secrets to its protected
configuration volume and backs up that volume along with PostgreSQL and Redis. Restore through the
platform's recovery flow with its independent unlock credential. Database-only exports cannot
regenerate the installation keys. Transition or re-pair deliberately when moving between platforms.

Do not change the pinned application image until the normal release produces an independently
verified digest. Run each wrapper's native release qualification before field distribution.
