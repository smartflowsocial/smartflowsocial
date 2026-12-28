# SmartFlowSocial

A scheduler for Nostr. Sign posts with your own signer. They go out on schedule, even while you are
offline.

You sign with a NIP-07 browser extension, such as Alby or nos2x, or with a NIP-46 remote signer,
such as Amber or nsecBunker. The server stores that signed event and publishes it later. Your Nostr
signing key stays in the signer.

The same code is the hosted service and a self-hosted install. There is no private edition of the
scheduler. A running deploy can lag this commit until the operator updates it. The license is the
[Unlicense](LICENSE).

Start at [Self-host SmartFlowSocial](https://smartflow.social/self-host/) for an AI installation
prompt or use the [production Docker Compose guide](./docs/getting-started/installation.md) for this
checkout. The
[latest stable release](https://github.com/smartflowsocial/smartflowsocial/releases/latest) links to
the current published version.

![SmartFlowSocial hero banner](./docs/readme-hero.svg)

[![CI](https://github.com/smartflowsocial/smartflowsocial/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/smartflowsocial/smartflowsocial/actions/workflows/ci.yml)
[![Node 26.13.1+](https://img.shields.io/badge/node-26.13.1%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![pnpm 12](https://img.shields.io/badge/pnpm-12.21.0-f69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![React Router 8.5](https://img.shields.io/badge/React_Router-8.5.1-CA4245?logo=reactrouter&logoColor=white)](https://reactrouter.com/)
[![PostgreSQL](https://img.shields.io/badge/postgres-primary-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/redis-jobs-DC382D?logo=redis&logoColor=white)](https://redis.io/)
[![License: Unlicense](https://img.shields.io/badge/license-Unlicense-blue)](LICENSE)

[Use the hosted service](https://app.smartflow.social) · [Run it yourself](#run-it-yourself) ·
[Documentation](./docs/README.md)

---

## What it is for

Write a batch of posts, put them on a queue, and attach reposts, quotes, and replies while you
draft. Plan them on a calendar. At the time you set, the worker publishes the event you already
signed. If publishing fails, the worker retries that job.

Drafts, templates, long-form articles (NIP-23), media, an engagement feed, signed DM broadcasts,
giveaways, and contests are in the same app. Lightning payouts can use NWC or BTCPay when those are
configured. The optional
[Blossom media gateway](https://github.com/smartflowsocial/smartflowsocial-blossom) and
[Blastr broadcast relay](https://github.com/smartflowsocial/smartflowsocial-blastr) deploy
separately. Profile and thread reads run in the app, cache in Redis, and can query public indexers
and relays.

The [feature coverage matrix](./docs/reference/feature-coverage-matrix.md) maps each area to its
documentation. It is an index of the docs, not a guarantee that every path is finished.

---

## Use the hosted service

1. Open [app.smartflow.social](https://app.smartflow.social).
2. Sign in with your signer.
3. Write a post and send it now, or schedule it. A scheduled post has to be signed before it can go
   out.

Next: [Hosted setup](./docs/getting-started/hosted.md) ·
[Posting](./docs/guides/user-guides/posting.md) · [Calendar](./docs/guides/user-guides/calendar.md)

---

## Run it yourself

Use [Docker Compose for production self-hosting](./docs/getting-started/installation.md). Pull the
selected release's pinned official image or build it locally. Compose uses that image for
migrations, the web application, and the worker. Redis handles jobs and caches Nostr reads.
Publishing and read processing run inside the application. Configured reads can query external
relays and indexers.

On Umbrel, install from the
[SmartFlowSocial Community App Store](https://github.com/smartflowsocial/smartflowsocial-umbrel). On
StartOS, use the
[signed package downloads](https://github.com/smartflowsocial/smartflowsocial-startos/releases) and
[sideloading instructions](https://github.com/smartflowsocial/smartflowsocial-startos#install-from-github-releases).
Check the package release for supported StartOS versions and qualification results.

The core scheduler runs without a SmartFlowSocial subscription or credentials. Self-hosted campaign
commission is 0%. File uploads can use your own object storage. Managed Blossom and Blastr remain
part of the eligible hosted plans.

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

Full index: [docs/README.md](./docs/README.md)

---

## How it is built

- [React Router](https://reactrouter.com/) 8.5.1 and TypeScript for the web app (React 19.2.7)
- PostgreSQL and Prisma for stored data
- Redis and BullMQ for the worker's jobs
- NIP-07 and NIP-46 for signing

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

- Hosted service: [app.smartflow.social](https://app.smartflow.social)
- Bugs and features: [Issues](https://github.com/smartflowsocial/smartflowsocial/issues)
- Questions: [Discussions](https://github.com/smartflowsocial/smartflowsocial/discussions)
- Changes: [CHANGELOG.md](./CHANGELOG.md)

[CONTRIBUTING.md](./CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md) ·
[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)

---

## License

[Unlicense](./LICENSE). Public domain.
