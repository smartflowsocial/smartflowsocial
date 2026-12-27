# Self-host smoke test

**Estimated time:** 30–60 minutes the first time, a few minutes after Postgres and Redis are up  
**Last updated:** 2026-11-16

Use the [production installation guide](./installation.md) to start the supported Compose stack.
This page describes release acceptance in a disposable environment. It uses a loopback relay and
test keys.

The following builds the web and worker and uses a separate PostgreSQL and Redis from
`docker-compose.clean-room.yml`. Run from the source checkout with the Node.js version in `.nvmrc`
and the pnpm version in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test:self-host-acceptance --up
```

## Steps

1. Install the Node.js patch in `.nvmrc`. Node 26 does not ship Corepack. Install Corepack and
   activate pnpm 12.21.0 (`package.json` `packageManager`).
2. Clone the repository and install:

```bash
git clone https://github.com/smartflowsocial/smartflowsocial.git
cd smartflowsocial
npm install --global corepack@0.36.0
corepack enable
corepack prepare pnpm@12.21.0 --activate
pnpm install
cp example.env .env
```

3. In `.env`, set at least:

```bash
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres
REDIS_URL=redis://127.0.0.1:6379
SFS_DEPLOYMENT_MODE=self_hosted
SESSION_SECRET=replace-with-32-or-more-random-characters
```

Generate `SESSION_SECRET` with `openssl rand -base64 32`. Leave storage, Blastr, Blossom, and
`OWNER_NWC` empty until you need those features.

4. Start data stores and apply the schema. Do not start a separate publisher.

```bash
pnpm docker
pnpm exec prisma generate
pnpm exec prisma migrate deploy
```

5. Prove the scheduled-publish path. This creates an ephemeral key, inserts one due post, runs the
   same job the worker runs, and deletes that user. The key is not a personal Nostr identity.

```bash
pnpm smoke:publish
```

Expected last line:

```text
self-host publish smoke passed post=<id> state=PUBLISHED publisher=local
```

`pnpm docker` publishes Postgres and Redis on `127.0.0.1` only. Use that address in `DATABASE_URL`
and `REDIS_URL`. The development passwords in `docker-compose.yml` are for a laptop. Do not start
that file on a public server.

5b. Before a release, prove the event reaches a relay. This starts a loopback relay and publishes
through the internal publisher. It does not use a public relay or a personal key.

```bash
pnpm test:relay-publish
```

Expected last line:

```text
relay publish integration passed post=<id> relay=ws://127.0.0.1:<port> events=1
```

The same command also checks a relay that is down, recovery after it accepts again, a second job for
an already published post, a bad signature, and an independent read of the stored event. The script
sets `NOSTR_PUBLISHER_ALLOW_PRIVATE_RELAYS=true` for that loopback relay only.

6. Start the app:

```bash
pnpm dev
```

`pnpm dev` starts the web server and the worker. Step 5 passed without one because the smoke script
calls the publish job directly. Posts you schedule in the browser are published by the worker that
`pnpm dev` started.

7. Check the process, then sign in with a NIP-07 extension or a NIP-46 remote signer at
   `http://localhost:3000`. Create a post and schedule it. The worker sends the event you signed
   straight to your relays. A JSON health response names the active backend:

```bash
curl -fsS -H 'accept: application/json' http://localhost:3000/healthcheck
```

`publisherBackend` is `internal`. `/healthcheck` without that header still returns `OK` when
Postgres is reachable. A 200 does not mean storage, Lightning, or a public relay is configured, and
it does not mean a relay accepted an event. Relay results are the `nostr_publisher_relay_total` and
`nostr_publisher_relay_latency_ms` series on the metrics ports.

## Pinned tag

`node scripts/self-host-clean-room.mjs` checks this checkout's Node and pnpm against `package.json`.
It does not clone a tag. `--migrate` runs only when both URLs are loopback.

The published tag is `v1.0.0-beta.2` at `5be28add1a8ef1d078e8ba9c885ca68249d0a54f`. Check that
commit out explicitly and follow the README in the tag. That tag still documents `SELF_HOSTED=true`
and optional HTTP adapters. This file describes the current source, which is ahead of the tag and
uses `SFS_DEPLOYMENT_MODE`. `main` can be behind `develop`. Neither branch tip is that release.

## What this does not prove

- A browser extension signed the smoke event. The smoke signs with `nostr-tools` so the job path can
  run without a person clicking a signer. Browser login is covered by `pnpm test:e2e:smoke` when
  Cypress is installed.
- The note reached a public relay. `pnpm smoke:publish` stops at the local signature stub.
  `pnpm test:relay-publish` reaches a relay on this machine through the internal publisher.
- Uploads, Blossom, Blastr, analytics, or Lightning work. Those stay off until their variables are
  set. Missing payout and cron secrets do not open those routes.
