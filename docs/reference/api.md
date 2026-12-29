# API Reference

This document describes all API endpoints available in SmartFlowSocial, including request/response
formats, authentication, error handling, and usage examples.

**Last verified:** 2026-11-09 (checked against `app/routes/api.*`, `app/routes/internal.*`, and
`cron.*`).

## Table of Contents

- [Overview](#overview)
- [Authentication](#authentication)
- [Base URL](#base-url)
- [Request/Response Format](#requestresponse-format)
- [Error Handling](#error-handling)
- [Endpoints](#endpoints)
- [Public, presence, and telemetry](#public-presence-and-telemetry)
- [Internal](#internal)
- [Cron Endpoints](#cron-endpoints)
- [Rate Limiting](#rate-limiting)
- [Best Practices](#best-practices)
- [Examples](#examples)

---

## Overview

All API routes are located in `app/routes/api.*.tsx`. These endpoints handle various background
operations for the application, including file uploads, post publishing, queue management, and user
operations.

**API Design Principles:**

- RESTful where applicable
- JSON request/response format
- Consistent error handling
- Authentication required for most endpoints

---

## Authentication

Most API endpoints require an authenticated session. Authentication is handled via Nostr login
(NIP-07 and NIP-46 flows) with session cookies.

### Authentication Flow

1. User logs in via Nostr extension
2. Server creates session cookie
3. Cookie included in subsequent requests
4. Server validates session on each request

### Authentication Headers

No special headers required. Session is managed via cookies.

### Unauthenticated Requests

Some endpoints may work without authentication (e.g., public health checks), but most require
authentication.

---

## Base URL

All API endpoints are relative to your SmartFlowSocial instance:

```
https://your-domain.com/api/...
```

For local development:

```
http://localhost:3000/api/...
```

---

## Request/Response Format

### Request Format

**Content-Type:** `application/json` (for JSON requests) or `multipart/form-data` (for file uploads)

**Example:**

```bash
curl -X POST https://your-domain.com/api/publish \
  -H "Content-Type: application/json" \
  -H "Cookie: session=..." \
  -d '{"signedEvent": {...}, "postId": "123"}'
```

### Response Format

**Success Response:**

```json
{
  "success": true,
  "data": { ... }
}
```

**Error Response:**

```json
{
  "error": "Error message",
  "status": 400
}
```

---

## Error Handling

All API endpoints return errors in a consistent format:

```json
{
  "error": "Error message",
  "status": 400
}
```

### HTTP Status Codes

| Code  | Meaning               | Description              |
| ----- | --------------------- | ------------------------ |
| `200` | OK                    | Request successful       |
| `201` | Created               | Resource created         |
| `400` | Bad Request           | Invalid parameters       |
| `401` | Unauthorized          | Not authenticated        |
| `403` | Forbidden             | Insufficient permissions |
| `404` | Not Found             | Resource not found       |
| `500` | Internal Server Error | Server error             |

### Error Types

- **ValidationError**: Invalid input (400)
- **NotFoundError**: Resource not found (404)
- **UnauthorizedError**: Not authenticated (401)
- **DatabaseError**: Database operation failed (500)
- **ExternalServiceError**: External service error (503)

---

## Endpoints

### Upload

#### POST `/api/upload`

Upload files to S3-compatible storage (or configured upload provider).

**Request:**

- Content-Type: `multipart/form-data`
- Body: FormData with `file` field
- Max file size: 100MB (for videos)

**Response:**

```json
{
  "success": true,
  "data": {
    "fileUrl": "https://storage.example.com/image.jpg"
  }
}
```

**Supported formats:**

- Images: JPEG, PNG, WebP, GIF
- Videos: MP4, WebM, MOV

**Note:** Files are automatically processed and optimized. Images are resized if needed.

---

#### POST `/api/upload-blossom`

Upload files to Blossom storage.

**Request:**

- Content-Type: `multipart/form-data`
- Body: File data and Blossom authentication

SmartFlow accepts metadata from two lanes:

- **Authoritative SFS lane**: tokenized uploads committed via `/internal/blossom/commit-batch` are
  quota/accounting source of truth.
- **Compatibility lane**: simple Blossom-auth uploads/mirror metadata are accepted for media
  metadata persistence but treated as non-authoritative for reservation/usage accounting.

**Response:**

```json
{
  "url": "https://blossom.example.com/image.jpg"
}
```

---

#### POST `/api/blossom/tokens`

Issue bulk upload tokens for SmartFlow Blossom v2. Requires user session.

This endpoint is the authoritative upload admission path for SFS quota-safe uploads.

**Request:**

```json
{
  "files": [
    {
      "sha256": "hex_sha256",
      "size": 12345,
      "type": "image/png",
      "filename": "example.png"
    }
  ]
}
```

**Response (partial success allowed):**

```json
{
  "uploadUrl": "https://blossom-api.smartflow.social/upload",
  "batchId": "uuid",
  "expiresIn": 900,
  "results": [
    { "sha256": "hex_sha256", "size": 12345, "token": "jwt", "expiresIn": 180 },
    { "sha256": "hex_sha256_b", "size": 99999, "error": "quota_exceeded" }
  ]
}
```

---

#### POST `/internal/blossom/commit-batch`

Internal server-to-server endpoint used by Blossom to commit successful uploads. Requires
`x-internal-secret` matching `BLOSSOM_INTERNAL_SECRET`.

**Request:**

```json
{
  "batchId": "uuid",
  "items": [
    {
      "jti": "uuid",
      "pubkey": "hex_pubkey",
      "sha256": "hex_sha256",
      "size": 12345,
      "type": "image/png",
      "url": "https://blossom-api.smartflow.social/sha-or-key"
    }
  ]
}
```

---

#### GET `/internal/blossom/policy`

Internal server-to-server policy endpoint used by SFS compatibility lane pre-checks. Requires
`x-internal-secret` matching `BLOSSOM_INTERNAL_SECRET`.

**Query:**

- `pubkey` (hex)

**Response:**

```json
{
  "active": true,
  "planId": "pro",
  "allowCompatUpload": true,
  "reason": "allowed"
}
```

Compatibility hardening policy:

- free/inactive/missing users return `allowCompatUpload: false`
- SFS treats lookup failures as fail-closed (`service_unavailable`)

---

#### POST `/api/upload-editorjs-image`

Upload images from the EditorJS rich text editor.

**Request:**

- Content-Type: `multipart/form-data`
- Body: Image file from EditorJS

**Response:**

```json
{
  "success": 1,
  "file": {
    "url": "https://storage.example.com/image.jpg"
  }
}
```

---

#### POST `/api/media/intents`

Create a media ingest intent (declare files before upload). Returns provider and upload
instructions.

**Request:**

```json
{
  "files": [
    { "fileName": "image.png", "size": 12345, "mimeType": "image/png", "sha256": "optional_hex" }
  ]
}
```

**Response:** Intent object with `provider` and per-provider upload details.

---

#### POST `/api/media/commit`

Commit media after successful upload (register URLs and metadata for the current user).

**Request:**

```json
{
  "items": [
    {
      "fileName": "image.png",
      "url": "https://...",
      "size": 12345,
      "mimeType": "image/png",
      "provider": "S3" | "BLOSSOM_PRIMAL" | "BLOSSOM_BLOSSTR" | "BLOSSOM_SFS" | "BLOSSOM_CUSTOM",
      "sha256": "optional_hex"
    }
  ]
}
```

**Response:** `{ "committed": [ ... ], ... }` with committed items.

---

### Posts

#### POST `/api/publish`

Publish a signed Nostr event to relays via the HTTP Nostr Publisher service.

**Request:**

```json
{
  "relays": ["wss://relay.example.com", "wss://relay2.example.com"],
  "event": {
    "id": "event_id",
    "pubkey": "pubkey",
    "created_at": 1234567890,
    "kind": 1,
    "tags": [],
    "content": "Hello Nostr!",
    "sig": "signature"
  }
}
```

**Response:**

```json
{
  "success": true,
  "message": "Published successfully"
}
```

**Note:** The event must be signed client-side before sending. This process publishes it to relays.

---

#### POST `/api/posts/batch`

Fetch multiple posts by ID for the current user.

**Request:**

```json
{
  "postIds": ["post_1", "post_2"]
}
```

**Response:** Array of post data for the given IDs (only posts owned by the user).

---

#### GET `/api/posts/:id`

Fetch a single post by ID for the current user.

**Response:** Post data (caption, content, fileUrl, scheduledFor, currentState, etc.) or 404 if not
found or not owned.

---

#### GET `/api/posts/thread-group`

Fetch ordered thread-group segments for post detail viewers.

**Query Parameters:**

- `groupId` (required)
- `postId` (required)

**Response:**

```json
{
  "segments": [{ "id": "post_1", "content": "..." }],
  "currentIndex": 0,
  "total": 1
}
```

---

#### POST `/api/post-stats`

Fetch post stats (engagement counts) for multiple Nostr event IDs.

**Request:**

```json
{
  "eventIds": ["event_id_1", "event_id_2"]
}
```

**Response:**

```json
{
  "stats": {
    "event_id_1": { "replies": 5, "reposts": 2, "likes": 10, ... },
    "event_id_2": { ... }
  }
}
```

---

#### GET `/api/publish-result`

Poll relay acknowledgements for a publish attempt.

**Query Parameters:** `postId` (required), `publishAttemptId` (required).

**Response:**

```json
{
  "acks": [{ "relayUrl": "wss://...", "status": "...", "receivedAt": "...", "createdAt": "..." }]
}
```

---

### Queue & Scheduling

#### POST `/api/queue-schedule`

Get the calculated next schedule time for a queue.

**Request:**

```json
{
  "queueTypeName": "Bitcoin News",
  "queueTypeId": "queue_123"
}
```

**Response:**

```json
{
  "nextScheduleTime": "2024-01-15T10:00:00Z",
  "formattedTime": "2024-01-15 10:00"
}
```

**Note:** Calculates next available time slot based on queue schedule rules (interval or fixed
slots).

---

#### POST `/api/effective-hashtags`

Get the effective hashtags for a post based on queue and preset settings.

**Request:**

```json
{
  "queueTypeName": "Bitcoin News",
  "queueTypeId": "queue_123"
}
```

**Response:**

```json
{
  "effectiveHashtags": "#nostr #bitcoin #lightning"
}
```

**Note:** Returns hashtag preset assigned to the queue type, or empty if none assigned.

---

### Search

#### GET `/api/global-search` / POST `/api/global-search`

Search across the application (posts, queues, etc.) for the current user.

**Query (GET):** `q` (required, min 2 characters), `context` (optional).

**Body (POST):** FormData with `q` (required, min 2 characters), `context` (optional).

**Response:**

```json
{
  "results": [ ... ],
  "total": 10
}
```

**Note:** Requires authentication. Returns up to 5 results per request.

---

#### GET `/api/search/thread-replies`

Fetch lazy child replies for a searched thread event.

**Query Parameters:**

- `parent_event_id` (required, 64-char hex)

**Response:** `{ "parent_event_id": "hex", "replies": [ ... ] }`

May return `400` for invalid event id or `502` when upstream fetch fails.

---

### User Management

#### GET `/api/user-upload-provider`

Get the current user's upload provider setting.

**Response:**

```json
{
  "provider": "S3"
}
```

---

#### GET `/api/primary-signer-profile`

Get the current user's preferred NIP-46 signer profile (non-secret metadata only).

**Response:**

```json
{
  "primarySignerProfile": { ... } | null
}
```

**Note:** Used for account-level preferred remote signer display/settings.

---

#### POST `/api/signer-reconnect`

Record NIP-46 signer reconnect outcome telemetry.

**Request:**

```json
{
  "success": true,
  "failureBucket": "TIMEOUT"
}
```

`failureBucket` is optional when `success` is `true`.

**Response:** `{ "ok": true }` or `429` when telemetry writes are rate-limited.

---

#### GET `/api/children`

Get child accounts linked to the current user.

**Response:**

```json
{
  "children": [
    { "npub": "npub1...", "profile": { ... } }
  ]
}
```

---

#### POST `/api/parent`

Manage parent-child account relationships.

**Request:**

```json
{
  "action": "request|accept|reject",
  "childNpub": "npub1..."
}
```

---

### Push Notifications

#### GET `/api/push-subscribe`

Get the VAPID public key for Web Push subscription. No request body. Used by the client before
calling POST to subscribe.

**Response:**

```json
{
  "publicKey": "BEl62iUYgUivxIkv69yViEuiHIa-I0..."
}
```

**Note:** Returns 503 if VAPID keys are not configured.

---

#### POST `/api/push-subscribe`

Subscribe to push notifications for the current user.

**Request:**

```json
{
  "endpoint": "https://...",
  "keys": { "p256dh": "...", "auth": "..." }
}
```

**Response:** `200` on success.

---

#### POST `/api/push-unsubscribe`

Unsubscribe from push notifications.

**Request:**

```json
{
  "endpoint": "https://..."
}
```

**Response:** `{ "success": true }` or 404 if subscription not found.

---

### External Data

#### GET `/api/zap-profile`

Get Lightning address (lud16) for a Nostr pubkey for NIP-57 zap flow. No authentication required.

**Query Parameters:** `npub` (required) - Nostr public key (npub or hex).

**Response:**

```json
{
  "lud16": "user@domain.com" | null
}
```

---

#### GET `/api/profile-display-name`

Get display name for a Nostr pubkey (e.g. for "Signing in as username"). No authentication required.

**Query Parameters:** `pubkey` (optional) - Nostr public key (npub or hex).

**Response:**

```json
{
  "displayName": "username" | null
}
```

---

#### GET `/api/link-preview`

Fetch Open Graph preview data from a public HTTP or HTTPS website. Requests use the standard ports,
follow up to three public redirects, and read up to 256 KiB.

**Query Parameters:**

- `url` - URL to fetch preview for

**Response:**

```json
{
  "success": 1,
  "meta": {
    "title": "Page Title",
    "description": "Page description",
    "image": { "url": "https://example.com/og-image.jpg" }
  }
}
```

---

#### GET `/api/thread-view`

Fetch a Nostr thread from the cache or relays.

**Query Parameters:**

- `eventId` - Root event ID

**Response:**

```json
{
  "events": [ ... ],
  "rootEvent": { ... }
}
```

---

#### POST `/api/feedback-dm`

Publish user-signed product feedback DM to the configured feedback inbox.

**Request:**

```json
{
  "event": { "...signed kind 4 event..." },
  "giftWraps": [{ "...optional signed kind 1059..." }]
}
```

**Notes:**

- Requires `FEEDBACK_INBOX_NPUB` to be configured.
- Enforces per-user feedback rate limiting.
- Optional NIP-17 gift wraps are only accepted when enabled and valid.

**Response:** `{ "success": true }`

---

### Engagement

#### POST `/api/engagement/mark-state`

Mark an engagement item (e.g. reply/mention) as handled or update replied-from-app state.

**Request:**

```json
{
  "eventId": "nostr_event_id",
  "repliedFromApp": true
}
```

**Response:** `{ "success": true }` or 400.

---

#### GET `/api/engagement/reply-templates` / POST `/api/engagement/reply-templates`

List (GET) or manage (POST) reply templates for the engagement feed.

**GET Response:**

```json
{
  "templates": [ { "slug": "...", "body": "..." }, ... ]
}
```

**POST Request:** JSON body with `action`: `"create"` (requires `slug`, `body`), `"update"`
(requires `id`, `slug` or `body`), or `"delete"` (requires `id`).

**Response:** `{ "success": true }` or 400.

---

### Broadcast Messaging

#### GET `/api/broadcast-audience-estimate`

Estimate audience size for graph-based audience types.

**Query Parameters:**

- `type` - currently supports `MUTUALS`

**Response:**

```json
{
  "count": 123,
  "fetchFailed": false
}
```

---

#### GET `/api/broadcast-eligible-pool`

Resolve eligible recipient pubkeys for a recipient pool.

**Query Parameters:**

- `pool` - `followers` or `mutuals`

**Response:** `{ "pubkeys": [ "hex_pubkey", ... ], "fetchFailed": false, "truncatedNote": null }`

---

#### GET `/api/broadcast-expand-saved-audience`

Expand a saved audience definition into eligible recipient pubkeys.

**Query Parameters:**

- `savedAudienceId` - audience id to expand

**Response:** `{ "pubkeys": [ "hex_pubkey", ... ], "fetchFailed": false }`

---

#### POST `/api/broadcast-recipient-profiles`

Fetch display profile data for recipient pubkeys.

**Request:**

```json
{
  "pubkeys": ["hex_pubkey_1", "hex_pubkey_2"]
}
```

**Response:** `{ "profiles": [ ... ] }`

---

#### POST `/api/broadcast-check-suppression`

Check which recipients are suppressed for the current user.

**Request:** `{ "pubkeys": ["hex_pubkey_1", "hex_pubkey_2"] }`

**Response:** `{ "suppressed": { "hex_pubkey_1": true, "hex_pubkey_2": false } }`

---

#### POST `/api/broadcast-inbox-hints`

Resolve cached inbox relay hints (kind `10050`) for recipients.

**Request:** `{ "pubkeys": ["hex_pubkey_1", "hex_pubkey_2"] }`

**Response:** `{ "hints": { "hex_pubkey_1": "wss://relay.example.com" } }`

---

#### POST `/api/broadcast-finalize`

Finalize a prepared broadcast campaign and begin signed delivery flow.

**Request:** JSON body validated by the server-side finalize schema (campaign id plus finalize
options).

**Response:** `{ "success": true, ... }` or `{ "error": "...", "code": "..." }` on validation/flow
errors.

---

### Error Metrics

#### GET `/api/error-metrics`

Get aggregate error metrics and statistics. The route requires a signed-in operator listed in
`ADMIN_NPUBS`.

**Query Parameters:**

- `summary` (boolean) - Return summary metrics with error rate
- `top` (number) - Get top N error codes (e.g., `?top=10`)
- `checkRate` (boolean) - Check if error rate is high

**Response (summary=true):**

```json
{
  "summary": {
    "totalErrors": 150,
    "errorsByCode": { ... },
    "errorsByType": { ... }
  },
  "errorRate": {
    "perMinute": 5.2,
    "isHigh": false,
    "threshold": 10
  }
}
```

**Response (top=N):**

```json
{
  "topErrors": [
    { "code": "VALIDATION_ERROR", "count": 45 },
    { "code": "NOT_FOUND", "count": 32 }
  ]
}
```

**Response (checkRate=true):**

```json
{
  "errorRate": 5.2,
  "isHigh": false,
  "threshold": 10
}
```

**Response (default):**

```json
{
  "metrics": { ... },
  "errorRate": 5.2
}
```

> **Note:** This endpoint requires authentication and should be restricted to admins in production.

---

### Admin

#### GET `/api/admin/fx-rates`

Fetch admin-facing BTC spot rates (used in referral/admin tooling).

**Auth:** Referral admin only.

**Response:** FX rate payload.

**Errors:**

- `403` for non-admin users
- `503` when rates are unavailable

---

### Payments

#### POST `/api/payment-status`

Check the status of a Lightning payment. Accepts JSON or FormData.

**Request (JSON):** `{ "paymentId": "payment_123" }`  
**Request (FormData):** `paymentId` field.

**Response:**

```json
{
  "status": "COMPLETED",
  "paid": true,
  "paidAt": "2024-01-15T10:00:00Z"
}
```

**Note:** GET returns 405; use POST with `paymentId` in body.

---

#### POST `/api/zap-pay`

Pay a BOLT11 invoice through the signed-in user’s configured NWC wallet.

**Request:**

```json
{
  "invoice": "lnbc1..."
}
```

**Response:** `{ "ok": true }` on success.

Possible error codes include:

- `401` with `{ "code": "UNAUTHENTICATED" }`
- `400` with `{ "code": "NO_NWC" }` if no wallet is configured
- `502` when upstream wallet payment fails/times out

---

#### POST `/api/btcpay/webhook`

Receive BTCPay Server webhook events (server-to-server).

**Auth:** Requires `BTCPAY_WEBHOOK_SECRET` and a valid `btcpay-sig` signature header.

**Response:** `{ "ok": true }` on accepted payload.

**Notes:**

- Returns `503` when webhook secret is not configured
- Returns `401` when signature verification fails

---

### Product Telemetry

#### POST `/api/product-session`

Track dashboard product-session lifecycle events for admin telemetry.

**Request:**

```json
{
  "phase": "start",
  "clientSessionId": "browser-session-id",
  "deviceCoarse": "desktop"
}
```

Supported `phase` values: `start`, `heartbeat`, `end`.

**Response:** `{ "ok": true }` (heartbeat may include `{ "throttled": true }`).

---

## Public, presence, and telemetry

### GET `/api/public/stats`

Aggregate publishing counts and up to 48 public profiles. Returns 404 when public stats are
disabled. Limited to 60 requests per minute per IP. `LANDING_STATS_ORIGINS` adds CORS origins.
Cached for 15 minutes. Details: [Public stats](../guides/public-stats.md).

### GET `/api/public/avatar/:npub`

A 96px public picture. 404 when public stats are disabled, the npub is unknown, or the account hid
its picture.

### GET and POST `/api/landing-presence`

Session required. GET reports availability and, when enabled, returns `hideFromLanding` and
`showNotice`. POST is CSRF-protected and requires public stats to be enabled: `intent=dismiss` marks
the notice seen; `intent=visibility` with `hideFromLanding=true` or `false` updates the opt-out and
drops the cached avatar.

### GET `/api/notification-asset?url=`

Same-origin proxy for an HTTPS image on an allowlist of media hosts, so push clients can show
pictures. Cached for 24 hours.

### POST `/api/web-vitals`

JSON body with `name` and `value`, and optional `id`, `path`, and `rating`. Logged for web-vital
monitoring. No session.

### POST `/api/engagement/defer-action`

Session required. JSON body: `eventId`, `actionType` (`reply`, `quote`, or `repost`), `mode`
(`draft` or `schedule`), and optional `content`, `scheduledFor`, `queueTypeId`, and `signedEvent`.
`mode=queue` is rejected.

### POST `/api/engagement/linked-action`

Session required. JSON body requires `eventId` and `kind` (`DRAFT`, `SCHEDULED_REPLY`,
`SCHEDULED_QUOTE`, `SCHEDULED_REPOST`, `QUEUED_REPLY`, `QUEUED_QUOTE`, or `QUEUED_REPOST`).
Optional: `state`, `postId`, `draftId`, `queueTypeId`, `label`, `scheduledFor`.

### GET `/api/queue-needs-resign?queueTypeId=`

Session and an active subscription. `queueTypeId` is required. Returns queue items that need to be
signed again.

### POST `/api/schedule-overlap-warning`

Session and CSRF. JSON body requires `scheduledFor`. Optional `queueTypeId` and `excludeContentId`.
Returns the overlap warning for that time.

### POST `/api/referral/manual-payout`

Pays one referrer from a BOLT11 invoice. JSON body: `referrer_npub`, `bolt11`, `amount_sats`.
`amount_sats` must be a number and must equal the invoice amount. Send
`REFERRAL_MANUAL_PAYOUT_SECRET` as `X-Referral-Payout-Secret`. The route returns 401 when the secret
is missing or wrong, and 404 when `REFERRAL_PAYOUTS_ENABLED=false`. A wrong secret never pays.

---

## Internal

### GET `/internal/subscription-status?pubkey=`

Called by the Blossom gateway with header `x-internal-secret` set to `BLOSSOM_INTERNAL_SECRET`. No
session. `active` is true only when that pubkey has a current subscription or lifetime access. A
missing secret, unknown pubkey, or disabled user does not return `active: true`.

---

## Cron Endpoints

### GET or POST `/cron/checksubscription`

Run the subscription renewal sweep once. The app worker already runs this on
`SUBSCRIPTION_RENEWAL_INTERVAL_MINUTES` (default 60, `0` disables it). This route is a manual
trigger for the same function.

Send `CRON_SECRET` as `X-Cron-Secret` or `Authorization: Bearer <secret>`. The route returns 401
when the secret is missing or wrong. POST is preferred. GET is accepted when the header matches.

The sweep charges a subscription only when the paid period has ended, the subscription is
`nwc_auto_renew` / `auto_renew`, and the wallet is still connected. A one-time Lightning purchase is
not charged again. Each charge uses the same confirmed invoice path as checkout.

### GET or POST `/cron/post-analytics`

Runs the paid post-analytics sweep. Uses the same `CRON_SECRET` check as `/cron/checksubscription`.
The worker also runs this on `POST_ANALYTICS_INTERVAL_MINUTES`.

### GET or POST `/cron/campaign-payout`

Runs trusted autopay for locked contests and giveaways whose payout settings allow it. Uses the same
`CRON_SECRET` check as `/cron/checksubscription`.

### GET or POST `/cron/cleanup-publish-acks`

Deletes publish-relay acknowledgement rows older than 30 days. Uses the same `CRON_SECRET` check.

### GET or POST `/cron/purge-retained-records`

Deletes `RetainedFinancialRecord` rows, referral payout audit rows, and anonymised referral earnings
older than 365 days. Earnings with a payout in flight are kept. The payment hash on an audit row
stays until that row is older than the window, which is what blocks paying the same invoice twice.
The worker also runs this purge every 24 hours unless `FINANCIAL_RECORD_PURGE_INTERVAL_HOURS=0`.
POST is preferred. GET still works and sends `Deprecation: true`. A missing secret returns 401. 365
days is the current product setting, not a legal conclusion.

### GET or POST `/cron/referral-payout`

Runs the referral payout batch. Uses the same `CRON_SECRET` check. Each invoice is amount-checked
before the wallet is called.

---

## Rate Limiting

SmartFlowSocial includes built-in Express rate limiting for sensitive routes (for example upload and
bulk post pathways) in `server.ts`.

You should still apply edge/proxy rate limiting (nginx, Cloudflare, API gateway) for layered
protection and DDoS resilience.

**Recommended Limits:**

- General API: 100 requests per 15 minutes per IP
- Upload endpoints: 20 requests per 15 minutes per IP
- Publish endpoints: 50 requests per 15 minutes per IP

### Implementing Rate Limiting

```typescript
import rateLimit from "express-rate-limit";

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // Limit each IP to 100 requests
});

app.use("/api/", apiLimiter);
```

---

## CORS

API endpoints are same-origin only by default. If you need cross-origin access, configure CORS in
`server.ts`.

### Enabling CORS

```typescript
// eslint-disable-next-line import/no-unresolved
import cors from "cors";

app.use(
  cors({
    origin: "https://allowed-origin.com",
    credentials: true,
  })
);
```

---

## Best Practices

### Making API Requests

1. **Always Handle Errors**: Check response status
2. **Use Proper Headers**: Set Content-Type correctly
3. **Validate Input**: Validate before sending
4. **Handle Timeouts**: Set appropriate timeouts
5. **Retry Logic**: Implement retry for transient errors

### Example: Error Handling

```typescript
async function apiCall() {
  try {
    const response = await fetch("/api/endpoint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || "Request failed");
    }

    return await response.json();
  } catch (error) {
    console.error("API call failed:", error);
    throw error;
  }
}
```

### Example: Retry Logic

```typescript
async function apiCallWithRetry(maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await apiCall();
    } catch (error) {
      if (i === maxRetries - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * (i + 1)));
    }
  }
}
```

---

## Examples

### Complete Example: Publishing a Post

```typescript
// 1. Sign event client-side
const signedEvent = await window.nostr.signEvent({
  kind: 1,
  content: "Hello Nostr!",
  created_at: Math.floor(Date.now() / 1000),
  tags: [],
});

// 2. Send to API
const response = await fetch("/api/publish", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
  },
  credentials: "include", // Include session cookie
  body: JSON.stringify({
    signedEvent,
    postId: "post_123",
  }),
});

// 3. Handle response
if (response.ok) {
  const result = await response.json();
  console.log("Published:", result.eventId);
} else {
  const error = await response.json();
  console.error("Error:", error.error);
}
```

### Complete Example: Uploading an Image

```typescript
const formData = new FormData();
formData.append("file", fileInput.files[0]);

const response = await fetch("/api/upload", {
  method: "POST",
  credentials: "include",
  body: formData,
});

if (response.ok) {
  const { url } = await response.json();
  console.log("Uploaded:", url);
}
```

---

## Additional Resources

- [Architecture Documentation](../getting-started/architecture.md) - System architecture
- [Nostr Integration](../reference/nostr.md) - Nostr protocol details
- [Troubleshooting Guide](../troubleshooting/common-issues.md) - Common issues and solutions
- [Security Guide](../guides/security.md) - Security best practices
