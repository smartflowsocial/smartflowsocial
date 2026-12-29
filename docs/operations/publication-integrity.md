# Publication integrity and NostrMash isolation

On December 29, 2026 two scheduled notes received 10 and 4 positive relay acknowledgements. The
subsequent creator-analytics retention reservation failed to connect to the private PostgreSQL
socket after the worker changed to UID 1000. The worker rolled back local finalization and sent a
failure push with the socket error. A read-only live check confirmed both repaired publication
records, the original ACK times, the restricted ACL, and successful connections for the creator,
user and financial roles.

## Delivery and recovery

Browser signing, including NIP-46 approval, supplies the exact signed envelope. Server validation
and authorization happen before dispatch. Scheduled work already has a durable envelope and a BullMQ
job sourced from the scheduling outbox. Both scheduled workers and both publish-now use cases use
the same local publication finalizer.

The publishing lease fences dispatch and updates. Before dispatch, one local transaction saves the
signed envelope, attempt ID, intended relay rows, and a delayed finalization outbox item. Per-relay
positive ACKs are recorded during fanout. Accepted ACK rows keep their original timestamps. Once the
exact attempt has a positive ACK, another local transaction writes the published state, event ID,
attempt ID, timestamp, state history, and any pending retention work. The local analytics
publication trigger still applies visibility, history resets and eligibility.

An ACK can reach the publisher immediately before the process dies or local persistence fails.
Recovery uses the persisted ACK or the timestamped receipt in the existing Redis relay ledger. It
never dispatches, re-signs, or treats a missing receipt as proof of rejection. The same signed event
may still be transmitted more than once by bounded relay retries if the first response was lost. A
confirmed attempt does not enter the ordinary replay path. The post remains pending if neither
source can establish the outcome. The dashboard distinguishes unresolved delivery from a rejection.
Operators can check the original event ID on the intended relays before classifying a long-lived
ambiguous attempt.

## Dependency inventory

| Integration                                                                             | Classification and outage behavior                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [In-process Nostr read chain](internal-nostr-read.md)                                   | Optional for profile display, thread and event enrichment, counts, relay-list discovery and read-backed search. Redis and public or self-hosted Primal-compatible sockets provide fallback. A shared time budget bounds synchronous reads. Transport failures preserve usable cache entries.                                                                                                                                             |
| Login and signer management                                                             | Signing proofs and NIP-46 traffic use signer relays and local challenge/session state. Profile lookup is bounded enrichment. Failed or malformed profile frames yield the local identity and default display values.                                                                                                                                                                                                                     |
| Publisher, core drafts, queues, posts and articles                                      | Core operations use local PostgreSQL, Redis and the configured Nostr relays. Scheduled reply, quote, repost and signed-reference retention previously blocked writes and is now scheduled transactionally on the retention outbox. Existing saved records remain readable.                                                                                                                                                               |
| Engagement-gated reposts, engagement feeds, search, broadcasts and historical discovery | Indexed counts, feeds and audience data are required for the capabilities that ask for them. The reader can fall back to Primal and the reaction gate can use direct relay evidence. A failed count lookup does not prove a threshold was missed. Broadcast dispatch uses its existing relays and delivery jobs.                                                                                                                         |
| Creator analytics, dashboard and export                                                 | Optional to publishing. NostrMash HTTP supplies historical events, counts, weekly coverage, reactions, relay sightings, follower/audience timelines, patterns and discovery. Existing local history and collection checkpoints stay available. Collection uses bounded requests, pagination and scheduled retries. Analytics checkpoints and recommendations can require retaining their exact sources before committing their own data. |
| Creator publication and post retention                                                  | Former publication coupling. Pending items share a bounded outbox lane, with jitter and backoff. Exact receipt operations remain idempotent and use the existing lifecycle locks and release reconciliation. The worker rechecks local sources, including history resets and deleted posts. An extended outage can outlast source availability. Failed obligations remain visible for investigation.                                     |
| Engagement, contest and giveaway evidence and financial quotes                          | Evidence-backed actions may require the explicitly configured role and exact lifecycle generation before committing a decision, locking a campaign, or preparing a financial obligation. Keep these checks in their own operations. Ordinary wallet payments and payout confirmation use wallet evidence. The separate giveaway relationship witness uses a bounded outbox lane.                                                         |
| Media and ordinary wallet operations                                                    | S3, Blossom and NIP-47/Lightning providers are separate boundaries. NostrMash may supply an optional historical media URL or indexed zap statistic. Upload transport, local media ownership, signing, wallet connection and payment settlement use their own providers and local records.                                                                                                                                                |
| Startup and observability                                                               | Candidate startup tests the mounted socket and each configured role from the candidate UID. Invalid configuration, missing mount and permissions fail qualification. A missing listener, refusal or timeout reports optional service degradation while core services start. Runtime connectivity is sampled via the existing worker metrics.                                                                                             |
| Historical publisher and cache Worker services                                          | Obsolete for app publishing and reading. Production keeps the in-process publisher and internal read chain. Existing compatibility read endpoints remain valid upstreams.                                                                                                                                                                                                                                                                |
| Self-hosted                                                                             | Custody roles and witness tokens are opt-in. The default public reader is supplementary and can fall back to the configured Primal-compatible reader. Core work can run with all optional upstreams unavailable.                                                                                                                                                                                                                         |

## Operations

The production custody systemd service owns the private socket. Its restricted ACL grants the
application UID directory traversal and socket connect permissions. The systemd startup hook clears
the previous owned socket before the SSH forward starts and grants the replacement socket after it
appears. The application mount stays read-only and the three database role grants remain distinct.

The release candidate runs the [runtime probe](../../scripts/custody-runtime.mjs) through the same
supervisor Coolify uses. CI exercises the real image UID, a read-only socket mount, three isolated
roles, a permission failure and a missing listener. Check the existing Prometheus worker scrape for
custody connectivity, event backlog and the oldest pending item. The integrity alert counts positive
ACKs with no matching published record. Nostr Watchdog can monitor public core availability through
its existing health probe. The private worker metrics stay on the existing protected metrics route.

On an integrity alert, correlate the attempt ID, owner, event ID and saved relay acknowledgement.
Use the finalization outbox and its original evidence. Regular queue replay is for a documented
unsuccessful relay delivery. A retention backlog should resume after the optional service recovers.
Check the pending age and the latest bounded evidence reconciliation result.

The migration widens the existing outbox constraint and preserves all old rows. Retain the schema on
rollback. Processes from before this change cannot process the new job types. Use the existing
controlled rollout to replace web and worker together. The current worker restores only job types an
older worker dead-lettered as unknown and retains the original relay evidence. Operators
investigating a known historical failure can use the original relay evidence without creating a new
signed event.
