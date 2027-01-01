# SmartFlowSocial

**Open-source Nostr publishing toolkit for scheduling, analytics, and Lightning-powered giveaways
and contests.**

Plan and publish Nostr content, see how it performs, and run campaigns from the same app. Approve
scheduled posts in your own Nostr signer in advance so they can go out while you’re offline.

Self-host with Docker Compose, Umbrel or StartOS, or use the hosted service. Both use the same
open-source application codebase, dedicated to the public domain under the [Unlicense](LICENSE).

[![CI](https://github.com/smartflowsocial/smartflowsocial/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/smartflowsocial/smartflowsocial/actions/workflows/ci.yml)
[![License: Unlicense](https://img.shields.io/badge/license-Unlicense-blue)](LICENSE)

[Use the hosted service](https://app.smartflow.social) · [Self-host](#run-it-yourself) ·
[Documentation](./docs/README.md) ·
[Latest stable release](https://github.com/smartflowsocial/smartflowsocial/releases/latest)

## Publishing and scheduling

Write notes, threads, polls and long-form articles. Add images and video, save drafts and reuse
templates. Publish now, choose a time on the calendar, or fill a recurring queue in batches. Attach
replies, quotes and reposts as follow-ups, or catch up on interactions in the engagement feed.

[![Weekly publishing calendar with scheduled posts and queue filters](https://smartflow.social/screenshots/showcase-light-1280.webp)](https://smartflow.social/screenshots/showcase-light-1280.webp)

[![Nostr composer with post, poll, thread and article tabs and options to publish now, schedule or queue](https://smartflow.social/screenshots/showcase-light-2-1280.webp)](https://smartflow.social/screenshots/showcase-light-2-1280.webp)

[Posting](./docs/guides/user-guides/posting.md) · [Calendar](./docs/guides/user-guides/calendar.md)
· [Engagement](./docs/guides/user-guides/engagement.md)

## Analytics

Compare the performance of published posts and follow-ups, track replies, reactions, reposts and
zaps, and explore follower trends. Review publishing history, queues and relay delivery. Some
reports depend on the coverage and access of the configured Nostr data provider.

## Lightning-powered giveaways and contests

Draw giveaway winners from eligible interactions on a Nostr post, or rank contest entries by your
scoring rules and lock the results. Connect a Nostr Wallet Connect (NWC) wallet to pay winners from
the app where enabled, or record payouts made separately. Hosted access and commissions depend on
the plan. Self-hosted campaign commission is 0%.

[Giveaways](./docs/guides/user-guides/giveaways.md) ·
[Contests](./docs/guides/user-guides/contests.md)

## Use the hosted service

Open [app.smartflow.social](https://app.smartflow.social), sign in with your Nostr signer, and
publish or schedule your first post. See the [hosted quickstart](./docs/getting-started/hosted.md).

### Signing and scheduled delivery

Use a NIP-07 browser extension such as Alby or nos2x, or a NIP-46 remote signer such as Amber or
nsecBunker. Your Nostr private key stays in the signer. SmartFlowSocial stores the signed event for
scheduled delivery, and the worker retries eligible delivery failures. The same signing workflow
applies on hosted and self-hosted installs.

## Run it yourself

| Platform       | Installation path                                                                                                                                                                                                                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker Compose | Follow the [production installation guide](./docs/getting-started/installation.md) for the pinned release image or a local build.                                                                                                                                                                                 |
| Umbrel         | Add the [SmartFlowSocial Community App Store](https://github.com/smartflowsocial/smartflowsocial-umbrel) on Umbrel 2.x.                                                                                                                                                                                           |
| StartOS        | Download the [latest signed package](https://github.com/smartflowsocial/smartflowsocial-startos/releases/latest) and follow the [sideloading instructions](https://github.com/smartflowsocial/smartflowsocial-startos#install-from-github-releases). Check the release notes for StartOS version and CPU support. |

Compose uses the same application image for migrations, the web app and the worker. PostgreSQL
stores application data, and Redis handles jobs and caches Nostr reads. The app handles Nostr
publishing and read processing, with external relays and indexers used for configured reads.

Self-hosting requires no SmartFlowSocial subscription or credentials. Configure your own object
storage or compatible Blossom provider for uploads. Managed
[Blossom storage](https://github.com/smartflowsocial/smartflowsocial-blossom) and
[Blastr relay fan-out](https://github.com/smartflowsocial/smartflowsocial-blastr) are optional
services on eligible hosted plans.

For work on the source, use the
[local development quickstart](./docs/getting-started/quickstart.md).

### Health endpoints

| Process        | Endpoint       | Where to check                                                     |
| -------------- | -------------- | ------------------------------------------------------------------ |
| Web            | `/healthcheck` | Port 3080 on the production Compose host, port 3000 in development |
| Web metrics    | `/metrics`     | Internal port 3010 (`METRICS_PORT`)                                |
| Worker metrics | `/metrics`     | Internal port 3011 (`WORKER_METRICS_PORT`)                         |

Send `Accept: application/json` to `/healthcheck` for deployment mode, active Nostr backends, and
the source commit. The
[production checks](./docs/getting-started/installation.md#verify-the-installation-and-sign-in) also
verify migrations and worker health.

Next: [Quickstart](./docs/getting-started/quickstart.md) ·
[Installation](./docs/getting-started/installation.md) · [Deployment](./docs/guides/deployment.md) ·
[Operations](./docs/guides/operations.md)

---

## Where to go next

| If you are…               | Start here                                                        | Then                                                  |
| ------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------- |
| Using the hosted service  | [Hosted quick start](./docs/getting-started/hosted.md)            | [Posting guide](./docs/guides/user-guides/posting.md) |
| Self-hosting              | [Production installation](./docs/getting-started/installation.md) | [Operations](./docs/guides/operations.md)             |
| Deploying                 | [Deployment guide](./docs/guides/deployment.md)                   | [Operations](./docs/guides/operations.md)             |
| Calling the API           | [API reference](./docs/reference/api.md)                          | [API development](./docs/guides/api-development.md)   |
| Contributing              | [CONTRIBUTING.md](./CONTRIBUTING.md)                              | [Testing guide](./docs/guides/testing.md)             |
| Looking up a term         | [Glossary](./docs/meta/glossary.md)                               | [Core concepts](./docs/getting-started/concepts.md)   |
| Reporting a vulnerability | [SECURITY.md](./SECURITY.md)                                      | [Security guide](./docs/guides/security.md)           |

[Full documentation](./docs/README.md) ·
[Feature and guide index](./docs/reference/feature-coverage-matrix.md)

---

## How it is built

- [React Router](https://reactrouter.com/), React and TypeScript for the web app
- PostgreSQL and Prisma for stored data
- Redis and BullMQ for the worker's jobs

Deeper map: [Architecture](./docs/getting-started/architecture.md). Threat boundaries:
[Threat model](./docs/reference/threat-model.md).

---

## Repository

- `app/` — React Router routes, features, and server modules
- `prisma/` — schema, migrations, and seed
- `docs/` — guides, reference, and operations
- `tests/` — unit, integration, Cypress, security, and performance
- `scripts/` — build and maintenance helpers
- `public/` — static assets

```bash
pnpm lint
pnpm typecheck
pnpm test
```

More suites: [Testing guide](./docs/guides/testing.md). Workflow:
[CONTRIBUTING.md](./CONTRIBUTING.md).

---

## Community

- Bugs and features: [Issues](https://github.com/smartflowsocial/smartflowsocial/issues)
- Questions: [Discussions](https://github.com/smartflowsocial/smartflowsocial/discussions)
- Changes: [CHANGELOG.md](./CHANGELOG.md)

[CONTRIBUTING.md](./CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md) ·
[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)

---

## License

[Unlicense](./LICENSE). Public domain.
