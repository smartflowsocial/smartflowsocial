# Internal Nostr read cache

Profile, thread, notification, and social-graph reads run in this Node.js process. Redis is the
cache. NostrMash and Primal-compatible sockets are upstream data sources. A clean self-hosted
install does not need Cloudflare Workers, Wrangler, Cloudflare KV, or `cache.smartflowsocial.com`.

This application does not call an external cache worker. Redis pages use key version `v2`.

```text
caller
  |
  v
fetchFromCache
  |
  v
Redis (key version v2 on the internal reader)
  | miss
  v
NostrMash HTTP          user_profile, user_infos, events, zap-free thread_view
  | miss, invalid, or unmapped
  v
NostrMash WebSocket     wss://api.nostrmash.com/primal/ws/v1
  | miss, invalid, timeout, or empty when another source may have the page
  v
Primal-compatible sockets
  |
  v
validate, then Redis
```

There is no read-backend switch. `NOSTR_READ_BACKEND`, `PRIMAL_CACHING_URL`,
`PRIMAL_HTTP_TIMEOUT_MS`, and `PRIMAL_HTTP_MAX_RETRIES` refuse to boot when set.

## What the app reads

The cache worker allowlist has 89 Primal request names. This app calls the ones below. The internal
reader does not send the rest. `network_stats`, `net_stats`, and `feed` stay accepted because the
old socket client accepted them. Nothing in this repository calls them today.

| Request                               | Callers                                     | First source                                     | If that source cannot answer                                                             | Redis TTL | Negative TTL |
| ------------------------------------- | ------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------- | --------- | ------------ |
| `user_profile`                        | login, engagement, giveaways, quote reposts | NostrMash HTTP summary                           | NostrMash socket, then Primal                                                            | 300s      | 30s          |
| `user_infos`                          | search, contests, broadcasts                | NostrMash HTTP profile batch                     | NostrMash socket, then Primal                                                            | 300s      | 30s          |
| `events`                              | search                                      | NostrMash HTTP event batch                       | NostrMash socket, then Primal                                                            | 30s       | 5s           |
| `thread_view`                         | threads, search, giveaways, post stats      | NostrMash HTTP when the note has no zap receipts | Sockets. Zapped threads skip native HTTP because kind 9735 receipts are not in that JSON | 30s       | 5s           |
| `event_actions`                       | giveaway likes and reposts                  | NostrMash socket                                 | Primal. A page of profile events is rejected                                             | 30s       | 5s           |
| `likes`, `reposts`, `replies`, `zaps` | aliases of `event_actions`                  | same as `event_actions`                          | same                                                                                     | 30s       | 5s           |
| `get_notifications`                   | mentions and quote reposts                  | NostrMash socket                                 | Primal. A finished empty page is a real empty inbox                                      | 15s       | 5s           |
| `contact_list`                        | social graph                                | NostrMash socket                                 | Primal. Empty is a real empty follow list                                                | 60s       | 10s          |
| `user_followers`                      | social graph                                | NostrMash socket                                 | Primal. Empty is a real empty follower list                                              | 60s       | 10s          |
| `mutual_follows`                      | social graph                                | NostrMash socket                                 | Primal. Empty is valid                                                                   | 60s       | 10s          |
| `parametrized_replaceable_event`      | naddr search                                | NostrMash socket                                 | Primal                                                                                   | 30s       | 5s           |
| `mutelist`                            | mute list                                   | NostrMash socket                                 | Primal. Empty is valid                                                                   | 60s       | 10s          |

Paid post analytics discover authors’ posts and track posts published in SmartFlow directly.
Snapshots prefer the NostrMash note summary used by its website. If the summary lacks counts,
analytics can use NostrMash’s event counts or this reader’s `thread_view` for complete statistics.
The dashboard shows the snapshot time and its source when recorded. A cache check or a missing event
cannot replace a saved NostrMash total.

NostrMash statistics frames are unsigned. They set `synthetic: true`, an empty `id`, and an empty
`sig`. Callers that need a signed Nostr event must ignore those frames. `isSyntheticCacheEvent`
recognizes them.

## Relationship eligibility

Broadcasts, giveaways and contests that require a follow use the native NostrMash membership API.
The Primal-compatible cache still serves profile and browse views. It does not provide relationship
decision evidence. A valid local winner has no publication-age cutoff. Missing lists, an accepted
replacement awaiting projection, incomplete projections and unavailable reads leave the decision
unresolved. Coverage is limited to the local graph.

An explicit synchronous decision supports at most 2,000 distinct one-way candidates or 1,000 mutual
candidates after deduplication. The client sends at most 50 pairs per request, runs at most four
requests concurrently and gives the membership attempt eight seconds. These service limits apply
alongside plan limits on final recipients. Without resumable verification, roster decisions use a
snapshot limited to 1,000 accounts. The followers snapshot enumerates projected candidates, and each
candidate needs separate membership evidence. The mutual snapshot verifies both directions in one
local snapshot. Rolling preview pages can be partial.

With the witness integration enabled, explicit giveaway verification uses durable, 200-pair steps
for up to 4,000 distinct candidates. The outbox can advance this checkpoint in the background. Draft
Custom broadcasts can resume up to 2,000 candidates in bounded steps. Draft Mutuals broadcasts can
resume up to 2,000 outgoing candidates against a pinned owner contact list and verify the reciprocal
relationships. A changed owner list invalidates that traversal. An exhausted verification checkpoint
still requires fresh final revalidation and the existing explicit lock or send action. These reads
describe the local NostrMash graph.

If a limit is exceeded, narrow the scope or choose an explicit recipient list. Retrying an oversize
request does not verify its remainder. Time-budget exhaustion ends the attempt without a decision.
Retry temporary backend failures and pending evidence after the backend recovers or the graph
catches up. For unsupported routes or credentials, check the deployed API contract and
authorization. Draft resolution and the final lock or send each read current evidence. Historical
results remain under their original rules.

Before customer rollout, observe the existing aggregate membership logs by direction, attempted
accounts, unknown accounts and reason. Verify completed decisions at the upper supported sizes and
measure deadline exhaustion, upstream request latency, throttling and unknown rates. These logs omit
candidate identities.

### Eligibility release and rollback

1. Deploy the migration-free NostrMash witness and mutual-candidate routes first. With the backend
   token unset, both routes should return 404. Verify ordinary `/api/v1/relationships/batch`
   separately.
2. Obtain approval for the SmartFlowSocial release, its four ordered Prisma migrations, and the
   dedicated secret. Provision the same secret in the corresponding deployment environments as
   `API_RELATIONSHIP_WITNESS_TOKEN` on NostrMash and `NOSTRMASH_RELATIONSHIP_WITNESS_TOKEN` on
   SmartFlowSocial. Do not copy it into source control, support logs, or browser settings. Reuse the
   existing managed secrets mechanism. Both app and outbox worker must use the same backend.
3. Keep eligibility finalization paused over the deployment. Drain any outstanding dispatch work
   with a compatible worker. Verify the migration order, existing outbox predicates, and new worker
   handlers before allowing finalization. Check an existing signed fixture through the ordinary and
   witness paths. An unauthenticated witness request must stay inaccessible.
4. Verify one preview, checkpoint continuation and final-decision revalidation on test workflows.
   Record the NostrMash snapshot timestamp, the candidate-set identity and the final workflow
   revision separately. The backend read and SmartFlowSocial write use separate transactions.

To roll back, pause affected finalizations and verify the state of outstanding dispatch requests
before replacing the worker. Complete or recover those requests using a compatible worker. Remove
the witness setting from SmartFlowSocial and restore the prior application and worker versions with
the additive database schema retained. Disable the dedicated backend token when its consumers are
drained. Check the recipient state before retrying any interrupted campaign. Leave completed
campaigns and recorded winners unchanged.

## Configuration

| Variable                | Default                                          | Role                                                                          |
| ----------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------- |
| `NOSTRMASH_BASE_URL`    | `https://api.nostrmash.com`                      | NostrMash HTTP. The token stays on the server.                                |
| `NOSTRMASH_API_TOKEN`   | unset                                            | Bearer token only when that deployment requires one.                          |
| `NOSTRMASH_WS_URL`      | `wss://api.nostrmash.com/primal/ws/v1`           | Compatibility socket. `/primal/ws` is rejected.                               |
| `PRIMAL_UPSTREAM_URLS`  | public `wss://cache1.primal.net/v1` and `cache2` | Optional custom Primal sockets, comma-separated.                              |
| `NOSTR_READ_TIMEOUT_MS` | `15000`                                          | Budget for one read. Each socket uses at most 3s to connect and 5s to answer. |

Socket URLs must be `ws://` or `wss://`, with a host and no username or password. The process
accepts at most eight. These values come from the operator's environment, not from a request. A
self-hosted operator can point them at a cache on a private address. Do not accept cache URLs from
users.

The internal reader does not publish an HTTP route. Browsers do not receive NostrMash tokens or the
upstream URL list.

Redis keys are `smartflow:primal:v2:<hash>`. The hash includes the request type and every parameter,
so two users do not share a notification or follow-list page. A user-scoped request without a pubkey
is not stored. Transport failures are not stored. A finished empty page for a type that can be empty
uses the negative TTL. Entries expire by TTL. Publishing a note does not scan Redis for related
pages. The short thread and reaction TTLs are the freshness mechanism.

One in-flight read is shared by concurrent callers of the same key. A failure is not remembered, so
the next call can try again. Redis errors are logged and the read continues against the upstreams.

## Metrics and logs

`/metrics` includes:

- `nostr_read_cache_total{result,request_type}` with `hit`, `miss`, `negative`, or `bypass`. Hits
  are upstream fetches that did not run.
- `nostr_read_upstream_total{source,result,request_type}`
- `nostr_read_upstream_latency_ms{source,request_type}`

`source` is `nostrmash-native`, `nostrmash-ws`, or `primal`. `result` is `success`, `empty`,
`unavailable`, `connect_timeout`, `response_timeout`, `invalid_response`, `unsupported`,
`rate_limited`, or `partial`.

Logs use the same source names. They include the request type and the socket host. They do not
include the NostrMash token, event content, or the full parameter object.

`/healthcheck` still returns `OK`. `Accept: application/json` adds `nostrReadBackend`. That field is
the selected reader. It does not prove an upstream answered.

## Staging

This repository has no staging deploy workflow, staging host, or staging credentials. Do not invent
a target and do not point this change at production.

Confirm the running process before comparing traffic:

```bash
curl -fsS -H 'accept: application/json' https://staging.smartflow.social/healthcheck
curl -fsS -H 'accept: application/json' https://app.smartflow.social/healthcheck
```

`nostrReadBackend` names the web process. On 18 November 2026 staging and production both reported
`internal`. That does not prove the worker process, and it does not prove an upstream read. Compare
the same accounts on both hosts. An empty page is valid only when the upstream finished. An upstream
failure must not be stored as an empty result.

This build has no cache-worker rollback. A non-empty `NOSTR_READ_BACKEND` or `PRIMAL_CACHING_URL`
refuses to boot.

Checks before any production change:

```bash
pnpm exec prettier --check \
  app/features/cache app/infra/nostr-read app/lib/nostrwebsocket.server.ts \
  app/lib/env.server.ts app/lib/redis-cache.server.ts \
  app/features/nostrmash/native-frames.server.ts \
  tests/unit/nostr-read-backend.test.ts tests/unit/nostr-read-policy.test.ts \
  tests/unit/nostr-read-socket.test.ts tests/unit/nostr-read-service.test.ts \
  tests/unit/redis-cache-failure.test.ts tests/unit/nostrmash/native-frames.test.ts \
  tests/integration/services/nostr-read-cache.test.ts \
  tests/integration/services/cache-service.test.ts
pnpm exec eslint \
  app/features/cache app/infra/nostr-read app/lib/nostrwebsocket.server.ts \
  app/lib/env.server.ts app/lib/redis-cache.server.ts \
  app/features/nostrmash/native-frames.server.ts \
  app/features/infra/services/healthcheck.server.ts
pnpm exec vitest run \
  tests/unit/nostr-read-backend.test.ts tests/unit/nostr-read-policy.test.ts \
  tests/unit/nostr-read-socket.test.ts tests/unit/nostr-read-service.test.ts \
  tests/unit/redis-cache-failure.test.ts tests/unit/nostrmash/native-frames.test.ts \
  tests/integration/services/nostr-read-cache.test.ts \
  tests/integration/services/cache-service.test.ts \
  tests/unit/healthcheck.server.test.ts
```

On the staging process, watch for one session:

- profile, thread, reaction, repost, zap total, notification, follower, and mute pages
- `nostr_read_cache_total` hits after the first load
- `nostr_read_upstream_total` failures when NostrMash is blocked and Primal still answers
- errors that name the request type when both are blocked, with the request ending inside
  `NOSTR_READ_TIMEOUT_MS`
- Redis memory and `nostr_read_upstream_latency_ms` p95
- no growth in open sockets after the page is idle

A useful failure drill blocks `NOSTRMASH_BASE_URL` and `NOSTRMASH_WS_URL` and confirms profile and
thread pages still load from Primal. Blocking the Primal sockets as well should fail the read
instead of hanging. Compare a paid analytics page before and after the drill. A SmartFlow post with
complete statistics available from a Primal-compatible socket should still collect engagement.

There is no side-by-side latency table from a live staging host in this change. The automated tests
use local sockets and fixtures.

## Production cutover

Do this only after the project owner accepts a staging result.

Production and staging already read through this process. No database migration. Redis keys are
`v2`. Confirm `/healthcheck` JSON says `nostrReadBackend: "internal"`.

This application does not call the cache worker. Decommissioning it is an owner action. See
[NostrMash utility migration](./nostrmash-utility-migration.md).

## Retiring the cache worker

Do this only after the owner accepts the production observation window.

- `PRIMAL_CACHING_URL` is already rejected at startup. Do not put it back.
- Search for clients of the worker's public CORS `POST` API outside this repository. This app is the
  only caller found here. The worker repository documents a public HTTP API, so an external client
  is possible. That search is not proof that none exist.
- The maintained utility is a new repository,
  [nostrmash/nostr-read-gateway](https://github.com/nostrmash/nostr-read-gateway). It is not a
  transfer of
  [smartflowsocial-cache-worker](https://github.com/smartflowsocial/smartflowsocial-cache-worker),
  and this application does not call it. Do not archive the old repository in the implementation
  change.
- Do not delete the Cloudflare script, KV, or route until the owner says so.

## What is still external

Removing the worker does not make reads independent of the network. Self-hosting this application
does not mean you are operating an independent Nostr indexer. The default internal reader still asks
NostrMash and the public Primal caches. An operator can replace either with their own base URL and
socket list. Direct relay reads remain a separate path, used for mention fallback and for
publishing. They are not a full replacement for indexed profiles, threads, and notifications.

### Relationship decision verification and rollout

Check participant → organizer for giveaways and contests, and recipient → sender for custom
broadcasts. Mutual broadcasts need both directions. Locking a giveaway rechecks the participant pool
against its preview fingerprint. Finalizing a broadcast rechecks the selected recipients before
accepting the signed batch and handing off to scheduled delivery. Refresh the preview or recipient
resolution when the set changes. Existing completed campaigns, frozen contests and locked giveaway
snapshots use their stored decisions. Operators can cancel an unresolved draft with existing
controls.

Monitor the aggregate reason counts and evaluated denominator from the relationship-read logs. For a
privacy-preserving initial check use a public fixture cohort with both followed and unfollowed
directions. Sample workflow batches only as aggregate outcomes without recording candidate or
organizer keys in the logs. The NostrMash audit's fixed windows found signed current lists for
29/1,024 metadata accounts and 31/1,019 zero-note accounts. The directed top-follower sample had
missing local lists for six of twenty sources. These are separate coverage proxies, without a
representative SmartFlowSocial unknown rate. Record valid, missing, conflicting and timed-out totals
before approving the customer-facing cutover.

Deploy and verify the backend's additive native relationship route and snapshot behavior before
enabling these consumer decisions. A missing backend contract leaves these decisions unsupported.
For a rollback keep affected finalization paused or use a client with equivalent directed checks and
explicit unknown handling. Legacy compatibility pages are suitable for display only. They do not
prove complete eligibility.

For the cross-repository contract check, use a local test-only PostgreSQL database. In the NostrMash
membership branch set `TEST_DATABASE_URL` to that database and run:

```bash
NOSTRMASH_RELATIONSHIP_TEST_PORT=56392 go test ./internal/api -run '^TestBatchRelationshipsLocalWinner$' -v -count=1
```

Once the fixture prints “relationship fixture ready”, run this in the SmartFlowSocial checkout
within one minute:

```bash
SFS_NOSTRMASH_RELATIONSHIP_TEST_URL=http://127.0.0.1:56392 pnpm exec vitest run tests/integration/nostrmash-relationship-contract.test.ts
```

The check uses the actual client, native handlers and PostgreSQL fixtures for directed membership
and reciprocal roster reads. The fixture accepts loopback connections only and shuts down
automatically.
