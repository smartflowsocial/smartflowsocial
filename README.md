# SmartFlowSocial

A scheduler for Nostr. Sign posts with your own signer. They go out on schedule, even while you are
offline.

You sign with a NIP-07 browser extension, such as Alby or nos2x, or with a NIP-46 remote signer,
such as Amber or nsecBunker. The server stores that signed event and publishes it later. Your Nostr
signing key stays in the signer.

The same code is the hosted service and a self-hosted install. There is no private edition of the
scheduler. A running deploy can lag this commit until the operator updates it. The license is the
[Unlicense](LICENSE).

Install a published release candidate using the
[production self-hosting guide](./docs/getting-started/installation.md). The
[release notes](https://github.com/smartflowsocial/smartflowsocial/releases) identify each published
snapshot.

![SmartFlowSocial hero banner](./docs/readme-hero.svg)

[![CI](https://github.com/smartflowsocial/smartflowsocial/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/smartflowsocial/smartflowsocial/actions/workflows/ci.yml)
[![Node 26.13.1+](https://img.shields.io/badge/node-26.13.1%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![pnpm 12](https://img.shields.io/badge/pnpm-12.21.0-f69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![React Router 8.5](https://img.shields.io/badge/React_Router-8.5.1-CA4245?logo=reactrouter&logoColor=white)](https://reactrouter.com/)
[![PostgreSQL](https://img.shields.io/badge/postgres-primary-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/redis-jobs-DC382D?logo=redis&logoColor=white)](https://redis.io/)
[![License: Unlicense](https://img.shields.io/badge/license-Unlicense-blue)](LICENSE)

[Use the hosted service](https://smartflow.social) · [Run it yourself](#run-it-yourself) ·
[Documentation](./docs/README.md)

---

## What it is for

Write a batch of posts, put them on a queue, and attach reposts, quotes, and replies while you
draft. Plan them on a calendar. At the time you set, the worker publishes the event you already
signed. If publishing fails, the worker retries that job.

Drafts, templates, long-form articles (NIP-23), media, an engagement feed, signed DM broadcasts,
giveaways, and contests are in the same app. Lightning payouts can use NWC or BTCPay when those are
configured. Blastr, Blossom, and NostrMash are separate projects. Profile and thread reads run in
this app and cache in Redis. Scheduling does not require them.

The [feature coverage matrix](./docs/reference/feature-coverage-matrix.md) maps each area to its
documentation. It is an index of the docs, not a guarantee that every path is finished.

---

## Use the hosted service

1. Open [smartflow.social](https://smartflow.social).
2. Sign in with your signer.
3. Write a post and send it now, or schedule it. A scheduled post has to be signed before it can go
   out.

Next: [Hosted setup](./docs/getting-started/hosted.md) ·
[Posting](./docs/guides/user-guides/posting.md) · [Calendar](./docs/guides/user-guides/calendar.md)

---

## Run it yourself

Use [Docker Compose for production self-hosting](./docs/getting-started/installation.md). It builds
the web application and worker from the selected release and starts them after PostgreSQL
migrations. Redis handles jobs and caches Nostr reads. Publishing and read processing run inside the
application. Configured reads can query external relays and indexers.

The core scheduler runs without a SmartFlowSocial subscription or credentials. Self-hosted campaign
commission is 0%. File uploads can use your own object storage. Managed Blossom and Blastr remain
part of the eligible hosted plans.

For work on the source, use the
[local development quickstart](./docs/getting-started/quickstart.md).

-------------- | ----------------------------------------------------------------------------------
| | Web | `http://localhost:3000` | | Web metrics | `http://localhost:3010/metrics` (`METRICS_PORT`)
| | Worker metrics | `http://localhost:3011/metrics` (`WORKER_METRICS_PORT`), while a worker is
running |

On a healthy `pnpm dev`:

```bash
curl -i http://localhost:3000/healthcheck
curl -I http://localhost:3000
curl http://localhost:3010/metrics
curl http://localhost:3011/metrics
```

`/healthcheck` returns `200` and `OK`. `X-Source-Commit` is the commit baked into that build, or
`unknown` when the image was built without one. A green CI run does not fill that header on a server
that was not built from the same commit. `Accept: application/json` returns the same fields plus
`publisherBackend` and `nostrReadBackend`. `/` returns success or a redirect. `/metrics` returns
Prometheus text.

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

- Hosted service: [smartflow.social](https://smartflow.social)
- Bugs and features: [Issues](https://github.com/smartflowsocial/smartflowsocial/issues)
- Questions: [Discussions](https://github.com/smartflowsocial/smartflowsocial/discussions)
- Changes: [CHANGELOG.md](./CHANGELOG.md)

[CONTRIBUTING.md](./CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md) ·
[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)

---

## License

[Unlicense](./LICENSE). Public domain.
