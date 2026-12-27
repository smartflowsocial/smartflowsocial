# Production self-hosting

SmartFlowSocial runs as a web application and a worker, backed by PostgreSQL and Redis. Install Git
and Docker Engine with Compose v2 on the host. The image supplies Node.js and pnpm. The core
scheduler needs a Nostr account and signer and access to your selected relays. It runs without
SmartFlowSocial credentials, a hosted subscription, Cloudflare, or private repositories.

## Install a published release

Use [v1.0.0-rc.3](https://github.com/smartflowsocial/smartflowsocial/releases/tag/v1.0.0-rc.3), a
release candidate. Follow the instructions in the checked-out release. For another version, select
its tag from the [release list](https://github.com/smartflowsocial/smartflowsocial/releases).

```sh
git clone --branch v1.0.0-rc.3 --single-branch https://github.com/smartflowsocial/smartflowsocial.git
cd smartflowsocial
```

## Configure and start

Create a project `.env` file with restrictive permissions. Generate these values once and retain
them across restarts and upgrades. If a `.env` already exists, preserve it and follow the upgrade
instructions below.

```sh
(
  set -C
  umask 077
  cat > .env <<ENV
POSTGRES_PASSWORD=$(openssl rand -hex 32)
SESSION_SECRET=$(openssl rand -hex 32)
CRON_SECRET=$(openssl rand -hex 32)
APP_URL=http://localhost:3080
ENV
)
```

The example URL is for local verification. For public access, set `APP_URL` to your HTTPS origin
before accepting sign-ins. Put a TLS-terminating reverse proxy on the same host and forward to
`http://127.0.0.1:3080`. Preserve the original Host and forwarded scheme. Expose only the proxy
publicly. Compose binds the web port to loopback and keeps PostgreSQL, Redis, and metrics private.

```sh
SOURCE_COMMIT="$(git rev-parse HEAD)" docker compose -f docker-compose.self-host.yml up --build -d
docker compose -f docker-compose.self-host.yml ps -a
curl --fail -H 'Accept: application/json' http://127.0.0.1:3080/healthcheck
```

PostgreSQL initializes its database in the named volume. The one-shot `migrate` container runs
`prisma migrate deploy`. The web and worker containers start after migrations succeed. Look for
`Exited (0)` on migrate and `healthy` on web and worker. The health response should report
`status: ok`, `deploymentMode: self-hosted`, internal publisher and read backends, and the
checked-out commit. The self-hosted scheduler does not need seed data.

Sign in using a NIP-07 browser extension or NIP-46 remote signer. Sign a post before scheduling it.
The worker sends the stored signed event to the configured relays when due. For a release test using
disposable keys and a loopback relay, see [Self-host acceptance](./self-host-smoke.md).

## Optional media and integrations

For uploads, add `STORAGE_ACCESS_KEY`, `STORAGE_SECRET`, `STORAGE_REGION`, and `STORAGE_BUCKET` to
`.env` for an S3 bucket you operate. The application uploads private objects. Set `STORAGE_CDN_URL`
to an HTTPS base URL that can serve those objects, preserving object keys, when media must be
reachable by other Nostr clients. Use credentials scoped to your bucket and run the Compose start
command again after changing the settings. If your account already has an explicit Blossom provider,
select **Server object storage** in **Settings → Media**. See
[storage configuration](../reference/configuration.md#storage-configuration).

Publishing and read processing are built in. Configured read paths can query external relays and
indexers, including NostrMash. The core scheduler works without running a separate indexer.
Self-hosting has no hosted subscription caps and charges 0% platform commission. Managed Blossom
storage and managed Blastr relay fan-out require their respective hosted entitlements. See the
[configuration reference](../reference/configuration.md) for other optional features.

## Backups and upgrades

Keep both named volumes. PostgreSQL holds application records and Redis holds pending work and
cached data. Before upgrading, stop web and worker and back up PostgreSQL, Redis data, `.env`, and
any media bucket. Keep the backups off-host and test restoration. For example, dump PostgreSQL:

```sh
docker compose -f docker-compose.self-host.yml stop web worker
docker compose -f docker-compose.self-host.yml exec -T postgres \
  pg_dump -U smartflow -d smartflow -Fc > smartflow.dump
```

Review the target [release notes](https://github.com/smartflowsocial/smartflowsocial/releases) for
schema changes. Fetch and check out the chosen tag in the same Compose project, keep your
configuration, and run the start and health commands again. Check the migration logs before opening
traffic. Keep volumes when stopping the stack. `docker compose down -v` deletes them. A database
rollback may require restoring the matching backup.

### Upgrading an older Compose installation

Older versions initialized PostgreSQL with the password `smartflow`. With an existing database
volume, initially set `POSTGRES_PASSWORD` to the database user's current password. Changing this
variable alone does not change a password inside an initialized volume. With web and worker stopped,
use the PostgreSQL `\password smartflow` command to set a fresh hexadecimal password, update `.env`,
and start the stack again.

## Other setups

- [Local development quickstart](./quickstart.md) for a host Node.js toolchain and hot reload.
- [Deployment and operations](../guides/deployment.md) for advanced deployments and the managed
  release workflow.
