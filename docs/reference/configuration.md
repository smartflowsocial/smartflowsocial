# Configuration Reference

Complete reference for all environment variables and configuration options in SmartFlowSocial.

---

## Table of Contents

- [Production Compose](#production-compose)
- [Required Variables](#required-variables)
- [Optional Variables](#optional-variables)
- [Storage Configuration](#storage-configuration)
- [Companion services](#companion-services)
- [Additional runtime variables](#additional-runtime-variables)
- [External Services](#external-services)
- [Development Settings](#development-settings)
- [Production Settings](#production-settings)
- [Validation](#validation)

---

## Production Compose

Use the [production installation guide](../getting-started/installation.md) and the
[Compose file](../../docker-compose.self-host.yml) from the same release. The project's `.env`
provides `POSTGRES_PASSWORD`, `SESSION_SECRET`, `CRON_SECRET`, and the public `APP_URL`. Compose
builds the database URL from the hexadecimal password, supplies the Redis URL, and selects
`self_hosted` mode. Set `SFS_IMAGE` to the release's public GHCR tag and OCI index digest (or the
tag of a local build). This selects the shared migration, web, and worker image. Changing the image
pin does not replace the database, Redis volumes, or optional settings.

Optional variables passed through by this file cover object storage, operator limits, Blastr, public
stats, and Nostr read and analytics providers. The bundled Compose file is the authoritative list.
Variables documented for other deployment types take effect only if explicitly passed into the
appropriate containers. Start with the guide's minimal `.env`.

## Required Variables

The runtime uses these settings. Compose supplies the internal connection URLs.

### DATABASE_URL

PostgreSQL connection string.

**Format:**

```
postgresql://[user]:[password]@[host]:[port]/[database]?schema=[schema]
```

**Examples:**

```env
# Native PostgreSQL (default port)
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/smartflow?schema=public

# pnpm docker: host port 5433, database name postgres (see docker-compose.yml)
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres

# Managed service (Supabase)
DATABASE_URL=postgresql://user:password@db.xxx.supabase.co:5432/postgres

# With SSL
DATABASE_URL=postgresql://user:password@host:5432/db?sslmode=require
```

**Validation:**

- Must be a valid PostgreSQL connection string
- Database must exist
- User must have CREATE, SELECT, INSERT, UPDATE, DELETE permissions

---

### SESSION_SECRET

Random secret for encrypting session cookies.

**Generate:**

```bash
openssl rand -base64 32
```

**Example:**

```env
SESSION_SECRET=your-random-32-character-secret-string-here
```

**Security:**

- Must be at least 32 characters
- Use a cryptographically secure random generator
- Never commit to version control
- Keep the same value across restarts and upgrades. A rotation invalidates existing sessions.

---

Keep this value through upgrades and restores. It supports browser sessions, encrypted saved wallet
and integration data, and existing broadcast unsubscribe links. Rotating it requires a credential
migration or reconnection plan and an assessment of existing unsubscribe links. Session revocation
alone uses the session records.

### Publisher

Signed events are published from this process. There is no publisher URL and no backend selector.
`NOSTR_PUBLISHER_BACKEND`, `NOSTR_PUBLISHER_URL`, `NOSTR_PUBLISHER_API_TOKEN`, and
`NOSTR_PUBLISHER_ALLOW_UNAUTHENTICATED` refuse to boot when set.

`NOSTR_PUBLISHER_ALLOW_PRIVATE_RELAYS=true` lets the publisher open loopback and private-network
relays, including `ws://` on those hosts. Leave it unset on hosted production. Link-local and
metadata addresses stay blocked.

---

### REDIS_URL

Redis connection string for BullMQ job queues. Prefer `rediss://` with a verified certificate for
remote Redis. Isolated single-host deployments can use a private local `redis://` connection.

**Format:**

```
redis://[username:password@][host]:[port]/[database]
rediss://[username:password@][host]:[port]/[database]
```

**Examples:**

```env
# Local development
REDIS_URL=redis://localhost:6379

# With password
REDIS_URL=redis://:password@localhost:6379

# With database number
REDIS_URL=redis://localhost:6379/0

# Managed service (Upstash)
REDIS_URL=rediss://default:password@xxx.upstash.io:6379
```

**Required for:**

- Scheduled post processing
- Background job queue
- Worker process functionality

---

### Storage Variables

Optional AWS S3 storage for image uploads.

#### STORAGE_ACCESS_KEY

Storage service access key.

```env
STORAGE_ACCESS_KEY=AKIAIOSFODNN7EXAMPLE
```

#### STORAGE_SECRET

Storage service secret key.

```env
STORAGE_SECRET=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY
```

#### STORAGE_REGION

Storage service region.

```env
STORAGE_REGION=us-east-1
```

#### STORAGE_BUCKET

Storage bucket name.

```env
STORAGE_BUCKET=my-smartflow-bucket
```

#### STORAGE_CDN_URL

Optional public CDN/domain base used for generated S3 media URLs. When set, uploaded file URLs are
returned as `${STORAGE_CDN_URL}/{object-key}` instead of the raw `*.s3.*.amazonaws.com` host.

```env
STORAGE_CDN_URL=https://cdn.smartflow.social
```

Notes:

- Do not include a trailing slash (it is tolerated, but normalized).
- This domain must publicly serve the same bucket/object keys.
- Use HTTPS for Nostr/media client compatibility.

See [Storage Configuration](#storage-configuration) for bucket setup.

---

## Optional Variables

### NODE_ENV

Application environment mode.

**Values:**

- `development` - Development mode (default)
- `production` - Production mode
- `test` - Test mode

**Example:**

```env
NODE_ENV=production
```

**Effects:**

- Development: Debug logging, hot reload
- Production: Optimized builds, error tracking
- Test: Test database, mock services

---

### PRIMAL_UPSTREAM_URLS

Optional Primal-compatible sockets. One URL, or a comma-separated list of at most eight. These are
the fallback after NostrMash. Unset uses the public Primal sockets.

```env
PRIMAL_UPSTREAM_URLS=wss://cache.example.com/v1
PRIMAL_UPSTREAM_URLS=wss://cache1.example.com/v1,wss://cache2.example.com/v1
```

`NOSTR_READ_BACKEND` and `PRIMAL_CACHING_URL` refuse to boot when set. See
[Internal Nostr read cache](../operations/internal-nostr-read.md).

**Default:** Public Primal sockets when this list is unset:

- `wss://cache1.primal.net/v1`
- `wss://cache2.primal.net/v1`

`cache.smartflowsocial.com` is not in that list.

**Used for:**

- Profile lookups (pfp, display names)
- Event fetching
- Thread views
- Engagement feed

---

### NOSTR_NSEC

Nostr secret key for server-side event signing and DMs.

**Format:**

```
nsec1...
```

**Example:**

```env
NOSTR_NSEC=nsec1abc123...
```

**Security Warning:**

- ⚠️ Keep this secret! Never commit to version control
- Store in secure secret management service
- Rotate if compromised

**Required for:**

- Sending subscription-related DMs
- Server-side event signing (when user extension unavailable)

---

### NOSTR_DM_NIP17_ENABLED

When **true** (default), the server attempts **NIP-17** private DMs (gift-wrapped kind `1059`) for
recipients who publish **kind `10050`** inbox relay lists. **NIP-04** (kind `4`) is always published
afterward for legacy clients.

Set to `false` to disable only the NIP-17 leg (NIP-04 remains).

**Example:**

```env
NOSTR_DM_NIP17_ENABLED=true
```

---

### FEEDBACK_INBOX_NPUB

**npub** (or hex pubkey) of the Nostr inbox that receives **Report a bug / Suggest a feature**
submissions from the dashboard sidebar. The user’s client **encrypts (NIP-04) and signs (kind 4)**
with their active identity - **NIP-07** (`window.nostr.nip04`) or **NIP-46** (`nip04_encrypt` on the
remote signer). The server only validates and **publishes** (`/api/feedback-dm`); no `NOSTR_NSEC` is
used for feedback. If **`NOSTR_DM_NIP17_ENABLED`** is on and this inbox has **kind `10050`** inbox
relays, clients may also submit two **NIP-17 gift wraps** using **NIP-44** via **`nip44_encrypt`**
(remote) or `window.nostr.nip44.encrypt` (extension).

When unset or invalid, the sidebar feedback control is hidden.

**Example:**

```env
FEEDBACK_INBOX_NPUB=npub1...
```

---

### OWNER_NWC

Nostr Wallet Connect string for receiving subscription payments.

**Format:**

```
nostr+walletconnect://pubkey?relay=wss://relay.example.com&secret=...
```

**Example:**

```env
OWNER_NWC=nostr+walletconnect://npub1...?relay=wss://relay.example.com&secret=...
```

**How to get:**

1. Use a Lightning wallet supporting NWC (Alby, Mutiny, etc.)
2. Generate connection string from wallet
3. Set as this environment variable

**Required for:**

- Accepting Lightning payments
- Subscription management
- **Referral payouts** (operator UI at `/dashboard/admin` and `cron.referral-payout`)

---

### ADMIN_NPUBS

Comma-separated list of operator **npubs** allowed to access the admin area under `/dashboard/admin`
(Overview, Analytics, Users, Operations, Referrals). Legacy URL `/dashboard/admin/earnings`
redirects to Referrals.

**Example:**

```env
ADMIN_NPUBS=npub1abc...,npub1def...
```

If unset or empty, no accounts have admin access.

Comparison accepts **either** bech32 `npub1…` **or** 64-character **hex** pubkeys, and normalizes
them to the same form. That matches how login works: Nostr auth v2 stores **`User.npub` as hex**,
while wallets usually show **`npub1…`** - you can paste either into `ADMIN_NPUBS`. Stray zero-width
characters are stripped. Watch **capital `I` vs lowercase `l`** when pasting bech32.

---

### SFS_DEPLOYMENT_MODE

`self_hosted` or `hosted`. This is the deployment mode. A development or test process with the
variable unset is self-hosted. `NODE_ENV=production`, and a process whose `APP_URL` or `COOLIFY_URL`
is `app.smartflow.social` or `staging.smartflow.social`, refuses to start until the mode is set.
That failure is intentional: an empty variable must not charge a platform commission, and a managed
install must not drop its commission because a variable was forgotten.

`hosted` keeps Free, Starter, Creator, Pro, Teams, and Founder limits. Platform commission stays
Free 10%, Starter 7.5%, Creator 5%, and 0% on Pro, Teams, and Founder. `self_hosted` unlocks
scheduling, queues, drafts, templates, bulk actions, broadcast sending, and giveaway presets without
a hosted plan, and the platform commission is 0% on every plan. Bitcoin network fees and Lightning
routing fees are separate.

Hosted production and staging set `SFS_DEPLOYMENT_MODE=hosted` before this build is deployed. The
previous image ignores the variable, so setting it first does not change the running service.
Rollback of the new image does not require removing it. See
[Deployment mode](../operations/deployment-mode.md).

### Operator caps

`SELF_HOSTED` is not a mode. A non-empty value refuses to boot. The mode is `SFS_DEPLOYMENT_MODE`.

The mode is read from the server process. A cookie, request, or account row cannot change it.
Switching it does not rewrite subscription rows. Hosted Blossom storage and SmartFlowSocial hosted
Blastr stay on the commercial plan. A self-hosted install can use Blastr only when
`BLASTR_ADMIN_URL` and `BLASTR_ADMIN_API_TOKEN` are both set to infrastructure the operator runs.

On a self-hosted install the contest and giveaway finalization commission is 0% for every plan. The
process does not create a platform-fee invoice and does not require `OWNER_NWC` for that fee. Winner
payouts still use a wallet the creator connects. Hosted rates stay Free 10%, Starter 7.5%, Creator
5%, and 0% on Pro, Teams, and Founder.

Optional caps, blank for no software cap and `0` or non-numeric for a closed cap:

- `SELF_HOSTED_MAX_FUTURE_SCHEDULED`
- `SELF_HOSTED_MAX_QUEUES`
- `SELF_HOSTED_MAX_DRAFTS`
- `SELF_HOSTED_MAX_TEMPLATES`
- `SELF_HOSTED_MAX_ACCOUNTS`
- `SELF_HOSTED_MAX_BROADCAST_RECIPIENTS`
- `SELF_HOSTED_MAX_CONCURRENT_BROADCASTS`
- `SELF_HOSTED_MAX_DAILY_BROADCAST_RECIPIENTS`
- `SELF_HOSTED_MAX_GIVEAWAY_WINNERS`

---

### NWC_PAY_TIMEOUT_MS and NWC_RECONCILE_TIMEOUT_MS

`NWC_PAY_TIMEOUT_MS` bounds one `pay_invoice`. Default `45000`. `NWC_RECONCILE_TIMEOUT_MS` bounds
`get_info` and `lookup_invoice` after that pay call times out. Default `15000`. A value that is not
an integer from 50 through 120000 is ignored and the default is used. When both the payment and the
lookup stay unresolved, the payout is `unknown`. The worker does not wait forever and it does not
send a second payment.

### REFERRAL_PAYOUTS_ENABLED

`true`, `1`, or `yes` (case-insensitive, surrounding spaces ignored) allow cron, admin, and manual
referral payouts to call the wallet. Any other value, including `false`, an empty string, or an
unset variable, keeps those routes from paying. `example.env` sets `false` so a new self-host does
not pay anyone. `OWNER_NWC` does not enable payouts.

A deployment that previously paid because `OWNER_NWC` was set and this flag was unset must set
`REFERRAL_PAYOUTS_ENABLED=true` before upgrading. Otherwise referral payouts stop. Production boot
requires `REFERRAL_MANUAL_PAYOUT_SECRET` when the flag is `true`, `1`, or `yes`. Uncertain payouts
stay claimed until reconciliation. See
[Payout reconciliation](../security/payout-reconciliation.md).

### REFERRAL_MANUAL_PAYOUT_SECRET

Not required merely to boot. `POST /api/referral/manual-payout` returns 401 when this is unset or
wrong, and 404 when `REFERRAL_PAYOUTS_ENABLED=false`. Send it as `X-Referral-Payout-Secret`.
Generate one with `openssl rand -base64 32`. Production requires it when `REFERRAL_PAYOUTS_ENABLED`
is `true`, `1`, or `yes`.

The invoice amount must equal `amount_sats`. Amountless invoices and invoices larger than the
declared amount are rejected before the wallet is called. Successful payouts are capped at
`REFERRAL_PAYOUT_MAX_SATS` (default 1,000,000) per invoice and `REFERRAL_PAYOUT_DAILY_CAP_SATS`
(default 5,000,000) per UTC day. Those caps do not replace a spending limit on the NWC wallet.

The signed-in operator UI at `/dashboard/admin` does not use this secret. It relies on `ADMIN_NPUBS`
and session auth, and it calls the same invoice checks.

---

### SUBSCRIPTION_RENEWAL_INTERVAL_MINUTES

How often, in minutes, the worker renews NWC auto-renew subscriptions. Default `60`. Set to `0` to
turn the worker sweep off.

Renewals do not depend on an outside cron. `GET` or `POST /cron/checksubscription` runs the same
sweep when you want to trigger it by hand.

---

### CRON_SECRET

Required in production for every `/cron/*` route: subscription renewal, post analytics, campaign
autopay, referral payout, publish-ack cleanup, and the retained-record purge. Send it as
`X-Cron-Secret` or `Authorization: Bearer <secret>`. When the secret is unset, those routes
return 401. They do not run the job. Generate one with `openssl rand -base64 32`.

POST is the preferred method. GET is still accepted when the secret matches, so an existing
scheduler can keep its URL and add the header. Do not put the secret in a query string.

The worker still runs subscription renewal, post analytics, and the retained-record purge on their
interval settings. Those in-process sweeps do not use this HTTP secret. The purge defaults to every
24 hours (`FINANCIAL_RECORD_PURGE_INTERVAL_HOURS`). Set that to `0` when an external scheduler is
the only caller. Campaign autopay, referral payout, and ack cleanup run only when something calls
their cron route.

`POST /cron/purge-retained-records` is the preferred manual call. `GET` still runs the purge when
the secret matches, and the response sets `Deprecation: true`. The production scheduler's method was
not changed, because an existing caller may still use GET. A missing or wrong secret returns 401 and
deletes nothing. The 365-day window is the software's current retention setting. It is not a
determination that 365 days satisfies a statute. The operator decides the period.

The worker also retries owned object deletions queued during account deletion. The default interval
is 60 seconds (`OWNED_OBJECT_DELETION_INTERVAL_SECONDS`). Set it to `0` to disable that sweep. The
rows remain in `OwnedObjectDeletion` until a later sweep deletes the objects. Count them with:

```sql
SELECT status, COUNT(*) FROM "OwnedObjectDeletion" GROUP BY status;
```

Do not select `objectKey` into logs. `FAILED` means the fast retry budget is exhausted and the
worker is still retrying slowly. `REJECTED` means the key failed the account-prefix check and was
not sent to storage.

---

### APP_URL

Canonical application URL. Used for CSRF origin validation and links in emails/push.

**Format:** Full URL including scheme, no trailing slash.

**Example:**

```env
APP_URL=http://localhost:3000
APP_URL=https://nostr.example.org
```

**Default:** Not set (some features may fall back to request host).

**Required for:**

- CSRF protection (origin check)
- Web Push VAPID subject when `VAPID_SUBJECT` is not set

---

### ALLOWED_ORIGINS

Comma-separated list of allowed origins for CSRF protection. Use when the app is accessed from
multiple domains (e.g. main domain + www).

**Example:**

```env
ALLOWED_ORIGINS=https://smartflow.social,https://www.smartflow.social
```

**Default:** If not set, only the same origin as the request is allowed.

---

### NOSTR_AUTH_V2_ENABLED

Enable server-issued Nostr login (challenge/verify flow). When enabled, the app exposes
`POST /auth/nostr/challenge` and `POST /auth/nostr/verify`.

**Values:** `true` | `false`

**Example:**

```env
NOSTR_AUTH_V2_ENABLED=true
```

**Default:** `true`

---

### MEDIA_PIPELINE_V2_ENABLED

Enable the unified media intent/commit pipeline (`/api/media/intents`, `/api/media/commit`).

**Values:** `true` | `false`

**Example:**

```env
MEDIA_PIPELINE_V2_ENABLED=true
```

---

### ENFORCE_NOSTR_SESSION_PUBKEY

Enforce that every signed Nostr event’s pubkey matches the active session pubkey. Prevents using one
session to sign as another identity.

**Values:** `true` | `false`

**Example:**

```env
ENFORCE_NOSTR_SESSION_PUBKEY=true
```

**Default:** `true`

---

### VAPID_PUBLIC_KEY

Public key for Web Push (VAPID). Required for browser push notifications.

**How to generate:**

```bash
npx web-push generate-vapid-keys
```

**Example:**

```env
VAPID_PUBLIC_KEY=BEl62iUYgUivxIkv69yViEuiHIa-I0...
```

**Required for:** Push notifications (optional feature).

---

### VAPID_PRIVATE_KEY

Private key for Web Push (VAPID). Keep secret.

**Example:**

```env
VAPID_PRIVATE_KEY=...
```

**Security:** Never commit to version control. Store in secret manager.

---

### VAPID_SUBJECT

Subject for Web Push (mailto or URL). Shown to users in push subscription UI.

**Example:**

```env
VAPID_SUBJECT=mailto:admin@smartflow.social
VAPID_SUBJECT=https://smartflow.social
```

**Default:** Falls back to `APP_URL` or a default mailto if unset.

---

### TEST_DATABASE_URL

Test database connection string (optional).

**Format:**

```
postgresql://user:password@host:port/testdb
```

**Example:**

```env
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/smartflow_test
```

**Default:** With `E2E_TEST=true`, an unset `DATABASE_URL` falls back to this value, then to
`postgresql://postgres:postgres@localhost:5432/smartflow_test`. That port is the code default, not
the `pnpm docker` host port (5433).

**Use case:**

- Separate test database
- Avoid polluting development data

---

### SENTRY_DSN

Sentry error tracking DSN (optional).

**Format:**

```
https://xxx@xxx.ingest.sentry.io/xxx
```

**Example:**

```env
SENTRY_DSN=https://abc123@o123456.ingest.sentry.io/123456
```

**How to get:**

1. Create project at [sentry.io](https://sentry.io)
2. Get DSN from project settings
3. Set as this environment variable

Sentry receives redacted failures and static code locations when configured. The application omits
request data, user identifiers, breadcrumbs, traces, profiles and session replay. Confirm project
access and retention in the monitoring console.

---

### METRICS_PORT

Port for the web process Prometheus endpoint (`GET /metrics`).

**Example:**

```env
METRICS_PORT=3010
```

---

### WORKER_METRICS_PORT

Port for the worker process Prometheus endpoint (`GET /metrics`).

**Example:**

```env
WORKER_METRICS_PORT=3011
```

---

### METRICS_TOKEN

Optional token to protect Prometheus endpoints.

---

### METRICS_ALLOWED_IPS

Optional allowlist of source IPs that can access Prometheus endpoints.

---

### BLOSSOM_INTERNAL_SECRET

Optional secret for `GET /internal/subscription-status`.
[SmartFlowSocial Blossom](https://github.com/smartflowsocial/smartflowsocial-blossom) calls that
route with header `x-internal-secret`. Set this to the same value as `SFS_INTERNAL_SECRET` on the
gateway. `SFS_INTERNAL_SECRET` and `SFS_UPLOAD_TOKEN_SECRET` are gateway variables, not variables of
this app.

**Example:**

```env
BLOSSOM_INTERNAL_SECRET=your-shared-secret-with-blossom-server
```

---

### BLOSSOM_SFS_API_URL

Optional base URL for Blossom API operations performed by the app server, including deletion of
objects this server stored. Unset means those calls do not run and do not fall back to
`https://blossom-api.smartflow.social`. Set that URL only when this install should use
SmartFlowSocial's hosted Blossom. A server you run yourself uses your own URL, or stays empty.

**Example:**

```env
# BLOSSOM_SFS_API_URL=https://blossom.example.com
```

---

### BLOSSOM_SFS_PUBLIC_URL

Set this to the gateway’s `BLOSSOM_PUBLIC_URL` when the public media base differs from
`BLOSSOM_SFS_API_URL`. Gateway callbacks can record only content-addressed paths at this HTTPS base.
Uploaded blobs become public by URL even before the associated post is published. The application
media library and its redirect routes require the owning account.

For compatibility providers with a separate CDN, operators can set `BLOSSOM_COMPAT_CDN_BASES` to
comma-separated `upload-base=public-media-base` pairs. Each base includes its HTTPS origin and any
path prefix. The app verifies the content-addressed public object at that base without following
redirects.

### BLOSSOM_UPLOAD_TOKEN_SECRET

Optional secret used to sign Blossom v2 upload tokens issued by `POST /api/blossom/tokens`. If
omitted, SmartFlow falls back to `BLOSSOM_INTERNAL_SECRET` for signing.

Set this to the same value as `SFS_UPLOAD_TOKEN_SECRET` on the Blossom gateway. The gateway rejects
startup when that secret matches `SFS_INTERNAL_SECRET`.

**Example:**

```env
BLOSSOM_UPLOAD_TOKEN_SECRET=your-upload-token-signing-secret
```

---

### ENABLE_NOSTR_DELETE_EVENTS

Feature flag for asynchronous Nostr deletion requests (`kind:5`) when users delete published
posts/longform content.

When enabled, local delete still completes immediately, and relay delete requests are emitted
through the outbox worker in best-effort mode.

```env
ENABLE_NOSTR_DELETE_EVENTS=false
```

Recommended rollout:

1. Start with `false` in production.
2. Enable in staging and monitor outbox dead-letter / relay ACK outcomes.
3. Enable in production once relay error rates are acceptable.

---

### NIP88_POLLS_ENABLED

When `true`, enables NIP-88 **polls** in the product: poll composer on **New post**,
`PostType.POLL`, kind **`1068`** publish/schedule, vote submission (**`1018`**) through
`/api/publish` with merged execution + poll relays, and in-app tally subscriptions.

Defaults to **off**; safe for production until you intentionally roll out.

```env
NIP88_POLLS_ENABLED=true
```

**Related:** [Nostr reference - NIP-88](./nostr.md#nip-88-polls-kind-1068--1018)

---

### CONTESTS_V1_ENABLED

When `true`, enables Contests v1 UI/routes under `/dashboard/contests`.

```env
CONTESTS_V1_ENABLED=true
```

---

### SUBSCRIPTION_CHECKOUT_V2_ENABLED

When `true`, enables dual-lane subscription checkout flows.

```env
SUBSCRIPTION_CHECKOUT_V2_ENABLED=true
```

---

### BTCPAY_URL

Base URL for BTCPay Server Greenfield API.

```env
BTCPAY_URL=https://btcpay.yourdomain.com
```

---

### BTCPAY_API_KEY

Greenfield API key used by SmartFlowSocial to create/query BTCPay resources.

```env
BTCPAY_API_KEY=your-btcpay-greenfield-api-key
```

---

### BTCPAY_STORE_ID

BTCPay Store ID associated with your checkout/invoice flows.

```env
BTCPAY_STORE_ID=your-store-id
```

---

### BTCPAY_WEBHOOK_SECRET

Secret used to verify signatures for `POST /api/btcpay/webhook`.

```env
BTCPAY_WEBHOOK_SECRET=your-webhook-secret
```

---

## Storage Configuration

Create an S3 bucket and give the application credentials scoped to operations on that bucket.
Configure `STORAGE_ACCESS_KEY`, `STORAGE_SECRET`, `STORAGE_REGION`, and `STORAGE_BUCKET`. For public
media URLs, configure `STORAGE_CDN_URL` to an HTTPS base that can serve the private bucket objects
under their generated object keys. See the
[production guide](../getting-started/installation.md#optional-media-and-integrations).

Hosted Blossom is a separate media gateway with its own R2 configuration and entitlement checks.

## Companion services

Blossom and Blastr are optional deployments. The standard Compose file passes the Blastr admin
settings through. The Blossom variables in this table are for app-side integration with a separately
configured gateway. For uploads on a standard install, use your own object storage or select a
compatible Blossom provider in the app.

| Service   | Repository                                                                            | App variables                                                                   |
| --------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Blastr    | [smartflowsocial-blastr](https://github.com/smartflowsocial/smartflowsocial-blastr)   | `BLASTR_ADMIN_URL`, `BLASTR_ADMIN_API_TOKEN`                                    |
| Blossom   | [smartflowsocial-blossom](https://github.com/smartflowsocial/smartflowsocial-blossom) | `BLOSSOM_SFS_API_URL`, `BLOSSOM_INTERNAL_SECRET`, `BLOSSOM_UPLOAD_TOKEN_SECRET` |
| NostrMash | [nostrmash](https://github.com/nostrmash/nostrmash)                                   | `NOSTRMASH_BASE_URL` (default `https://api.nostrmash.com`), `NOSTRMASH_WS_URL`  |

Blastr sync is a no-op when `BLASTR_ADMIN_URL` is unset. Profile lookups run in this process.
NostrMash and public Primal sockets are the default upstreams.

---

## Additional runtime variables

Read in `app/lib/env.server.ts` and not given their own section above.

| Variable                               | Default                                | Purpose                                                                                                                                                                          |
| -------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                 | `3000`                                 | HTTP listen port.                                                                                                                                                                |
| `HOST`                                 | `0.0.0.0`                              | HTTP listen host.                                                                                                                                                                |
| `NOSTR_PUBLISHER_ALLOW_PRIVATE_RELAYS` | unset                                  | `true` allows the publisher to open private and loopback relays.                                                                                                                 |
| `REFERRAL_PAYOUT_MAX_SATS`             | `1000000`                              | Maximum sats in one referral invoice.                                                                                                                                            |
| `REFERRAL_PAYOUT_DAILY_CAP_SATS`       | `5000000`                              | Maximum sats marked successful in one UTC day.                                                                                                                                   |
| `PRIMAL_UPSTREAM_URLS`                 | public Primal sockets                  | Optional comma-separated `ws://` or `wss://` list.                                                                                                                               |
| `NOSTRMASH_BASE_URL`                   | `https://api.nostrmash.com`            | NostrMash HTTP origin.                                                                                                                                                           |
| `NOSTRMASH_WS_URL`                     | `wss://api.nostrmash.com/primal/ws/v1` | NostrMash compatibility socket. `/primal/ws` is rejected.                                                                                                                        |
| `NOSTR_READ_TIMEOUT_MS`                | `15000`                                | Budget for one internal read, from 3000 to 30000.                                                                                                                                |
| `NOSTRMASH_API_TOKEN`                  | unset                                  | Bearer token for NostrMash, only when that deployment requires one.                                                                                                              |
| `BLASTR_ADMIN_URL`                     | unset                                  | Blastr origin. Unset disables entitlement and policy sync.                                                                                                                       |
| `BLASTR_ADMIN_API_TOKEN`               | unset                                  | Sent as `X-API-TOKEN` to Blastr admin routes.                                                                                                                                    |
| `OWNER_NWC_RELAY`                      | unset                                  | One relay URL that overrides relays embedded in `OWNER_NWC`.                                                                                                                     |
| `OWNER_NWC_RELAYS`                     | unset                                  | Comma-separated relay override. Used before `OWNER_NWC_RELAY`.                                                                                                                   |
| `POST_ANALYTICS_INTERVAL_MINUTES`      | `60`                                   | Worker sweep interval. `0` disables it.                                                                                                                                          |
| `POST_ANALYTICS_BATCH_SIZE`            | `40`                                   | Notes per analytics sweep.                                                                                                                                                       |
| `POST_ANALYTICS_CONCURRENCY`           | `4`                                    | Concurrent NostrMash calls inside one sweep.                                                                                                                                     |
| `RELAY_HEALTH_STORE`                   | `memory`                               | `memory` or `redis`.                                                                                                                                                             |
| `RUNWAY_LOW_CRON_INTERVAL_MINUTES`     | `60`                                   | Runway-low sweep interval. `0` disables the worker scheduler.                                                                                                                    |
| `WATCHDOG_URL`                         | unset                                  | Optional full https heartbeat URL, including `/v1/heartbeats/sfs-worker`. Unset disables it. Future-dated jobs are not backlog. Progress counts completions since process start. |
| `WATCHDOG_HMAC_SECRET`                 | unset                                  | HMAC secret for `WATCHDOG_URL`, at least 32 characters. Must match that monitor's key.                                                                                           |
| `DISABLE_RATE_LIMIT`                   | unset                                  | `true` disables rate limits (tests and local debugging).                                                                                                                         |
| `SIGNING_MULTI_SLOT`                   | unset                                  | `true` keeps more than one in-flight signing attempt. Exposed to the browser as `window.ENV`.                                                                                    |
| `PUBLIC_STATS_ENABLED`                 | enabled on hosted                      | Set `true` to enable public stats and the avatar proxy on self-hosted installations. Set `false` to disable both.                                                                |
| `LANDING_STATS_ORIGINS`                | `https://smartflow.social`             | Extra comma-separated CORS origins for public stats.                                                                                                                             |
| `REFERRAL_LANDING_URL`                 | `https://smartflow.social`             | Base URL used in referral links.                                                                                                                                                 |
| `FLY_REGION`                           | unset                                  | Set by Fly.io. Returned on responses as `x-fly-region`.                                                                                                                          |
| `PRIMARY_REGION`                       | unset                                  | Fly primary region. With `FLY_REGION`, used to route database connections.                                                                                                       |
| `ENABLE_SOURCE_MAPS`                   | unset                                  | `true` enables source maps outside production. Production always enables them.                                                                                                   |
| `E2E_TEST`                             | unset                                  | `true` fills missing required variables with test defaults.                                                                                                                      |
| `CYPRESS`                              | unset                                  | Set by Cypress. Bypasses rate limits during end-to-end tests.                                                                                                                    |
| `COOLIFY_URL`                          | unset                                  | Used as an allowed origin when `APP_URL` is unset.                                                                                                                               |

### Versioned audience history

`ANALYTICS_VERSIONED_AUDIENCE_ENABLED=true` enables separate versioned audience observation capture
and its paid history view. It defaults to off.

`ANALYTICS_VERSIONED_AUDIENCE_RETENTION_DAYS` sets the number of UTC days retained for
`local-audience-v1`. Accepts 366 or more after retention approval. Unset or `0` disables expiry. See
[analytics operations](../operations/analytics-weekly.md#versioned-local-audience-observations).

---

The optional server-only `NOSTRMASH_RELATIONSHIP_WITNESS_TOKEN` enables resumable relationship
verification for explicit giveaway participants and for Custom and Mutuals broadcasts. The
application and outbox worker must use the same NostrMash deployment and token. Leave it unset until
the corresponding NostrMash APIs, SmartFlowSocial checkpoint and outbox migrations, and the customer
eligibility rollout have been approved. Resumable Mutuals additionally requires the native
mutual-candidate API and complete-roster witness revalidation. Older compatible native backends
still use their bounded verified mutual snapshot. Draft checkpoints use the existing private
broadcast checkpoint. They are cleared on finalization, cancellation, deletion, or the next
attempted resume after expiry.

Durable broadcast dispatch requires the `20261220121000_broadcast_dispatch_outbox` migration and a
worker that recognizes `BROADCAST_DISPATCH_REQUESTED`. Drain or replace older outbox workers before
enabling finalization with the new application. The worker forwards at most 20 ready recipients per
campaign claim using the existing recipient queue and job IDs. To roll back, first stop new
broadcast finalizations, drain outstanding broadcast dispatch requests with a compatible worker,
then replace the application and workers. A pending or dead-lettered dispatch request means delivery
may be incomplete. Check the recipient states before recovering an affected campaign.

## External Services

### Nostr publisher

**Required:** The internal publisher is part of this app.  
**Purpose:** Publish already signed Nostr events to relays.

```env
SFS_DEPLOYMENT_MODE=self_hosted
```

There is no publisher URL. A non-empty `NOSTR_PUBLISHER_URL` refuses to boot.

---

### Nostr reads and Primal

**Required:** The reader is part of this app. Public NostrMash and Primal upstreams are used unless
you replace them.  
**Purpose:** Profile and event lookups

```env
SFS_DEPLOYMENT_MODE=self_hosted
# Optional replacement for the public Primal sockets:
# PRIMAL_UPSTREAM_URLS=wss://cache.example.com/v1
```

See [Internal Nostr read cache](../operations/internal-nostr-read.md).

---

## Development Settings

### Recommended Development Configuration

```env
# Database (pnpm docker)
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres

# Session
SESSION_SECRET=dev-secret-change-in-production

# Redis
REDIS_URL=redis://localhost:6379

# Environment
NODE_ENV=development
```

---

## Production Settings

### Advanced production configuration

For the standard stack, follow [production self-hosting](../getting-started/installation.md). The
following example is for operators who run the application processes and their data stores
separately. Generate distinct, random production secrets and use your own HTTPS origin.

```env
DATABASE_URL=postgresql://user:password@database.example.org:5432/smartflow?sslmode=require
REDIS_URL=rediss://default:password@redis.example.org:6379
SESSION_SECRET=<generated-secret>
CRON_SECRET=<separate-generated-secret>
APP_URL=https://nostr.example.org
SFS_DEPLOYMENT_MODE=self_hosted
NODE_ENV=production
```

See the [advanced deployment guide](../guides/deployment.md#advanced-deployments) for migration and
process startup. Add integration credentials only for the services you configure.

---

## Validation

From the production Compose checkout, use:

```sh
docker compose -f docker-compose.self-host.yml config --quiet
```

This checks Compose syntax and required variable interpolation without printing the resolved
configuration. Follow the
[startup and health checks](../getting-started/installation.md#verify-the-installation-and-sign-in)
to verify database authentication, migrations, and the worker.

---

## Related Documentation

- [Installation Guide](../getting-started/installation.md) - Setup instructions
- [Deployment Guide](../guides/deployment.md) - Production deployment
- [Security Guide](../guides/security.md) - Security best practices
- [Troubleshooting](../troubleshooting/common-issues.md) - Common issues

---

**Next:** [Installation Guide](../getting-started/installation.md) → Set up your environment
