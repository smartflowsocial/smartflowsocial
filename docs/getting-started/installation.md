# Production self-hosting

SmartFlowSocial runs as a web application and a background worker, backed by PostgreSQL and Redis.
The [production Compose file](../../docker-compose.self-host.yml) runs all four services and a
one-shot database migration. It uses the same application source as the hosted service.

For packaged installs, see the
[Umbrel Community App Store](https://github.com/smartflowsocial/smartflowsocial-umbrel) or
[StartOS sideloading instructions](https://github.com/smartflowsocial/smartflowsocial-startos#install-from-github-releases).

## Before you install

- Use a 64-bit Linux Docker host with Compose v2, the Docker Buildx plugin, Git, OpenSSL, and curl.
  Official application images target Linux AMD64 and ARM64. Check the release's qualification notes
  for tested hardware and platforms.
- A prebuilt install needs outbound access to GHCR and Docker Hub. Building a release from source
  also needs package registry access. Allow about 8 GB of Docker RAM and 20 GB of Docker storage
  when building locally. Runtime storage grows with PostgreSQL, Redis, media, and backups.
- The scheduler needs access to the relays you select. The default read paths also use public
  NostrMash and Primal Cache endpoints.
- For public access, have a DNS name and a way to terminate HTTPS on the Docker host. For sign-in,
  have a NIP-07 browser extension or NIP-46 remote signer.
- Inspect existing Compose projects, volumes, app configuration, and port 3080 before you start. If
  this is an upgrade, use the existing project and follow
  [Backups and upgrades](#backups-and-upgrades). For a disposable test, use a separate Docker
  environment if an existing installation shares the same Docker Engine. Compose project names
  isolate containers and volumes, while the app image tag is shared on an engine.

SmartFlowSocial credentials, a hosted subscription, Cloudflare resources, and separate publishing or
read gateways are unnecessary for this setup. The development file `docker-compose.yml` and the
[local development quickstart](./quickstart.md) are for source development.

### Measured runtime footprint

An idle, freshly migrated ARM64 Compose stack on an ARM64 Docker Desktop Linux VM used about 560 MiB
of container memory across the web, worker, PostgreSQL, and Redis. The application image reported
about 279 MB through `docker image inspect`. These measurements exclude the Docker VM, image
unpacking overhead, build cache, and growing data volumes. Small devices, sustained publishing load,
and NAS configurations need separate sizing. The source-build allowances above cover the build
toolchain and cache.

## Install a published release

Choose an immutable, stable `vMAJOR.MINOR.PATCH` tag from the
[GitHub releases](https://github.com/smartflowsocial/smartflowsocial/releases/latest). Open its
release notes and use the exact tag for the checkout and image. If that release predates image
distribution, follow the source-build instructions in its checkout.

```sh
# Set tag to the stable version you chose.
git clone --branch "$tag" --single-branch https://github.com/smartflowsocial/smartflowsocial.git
cd smartflowsocial
git describe --tags --exact-match HEAD
git rev-parse HEAD
docker buildx imagetools inspect "ghcr.io/smartflowsocial/smartflowsocial:$tag"
```

Check the image index digest against the **Publish stable OCI index** Actions summary for that
release. Check the index revision against the tag's commit. Copy the full
`ghcr.io/smartflowsocial/smartflowsocial:<tag>@sha256:<index-digest>` reference from the summary.
Compose uses the native image selected by the pinned index. Public images can be pulled anonymously.

## Configure and start

Create a project `.env` file with restrictive permissions. The command refuses to overwrite an
existing file. Generate the secrets once and keep them across restarts and upgrades.

```sh
(
  set -euC
  umask 077
  postgres_password=$(openssl rand -hex 32)
  session_secret=$(openssl rand -hex 32)
  cron_secret=$(openssl rand -hex 32)
  wallet_key=$(openssl rand -hex 32)
  unsubscribe_secret=$(openssl rand -hex 32)
  cat > .env <<ENV
POSTGRES_PASSWORD=$postgres_password
SESSION_SECRET=$session_secret
CRON_SECRET=$cron_secret
WALLET_ENCRYPTION_KEY=$wallet_key
BROADCAST_UNSUBSCRIBE_SECRET=$unsubscribe_secret
APP_URL=http://localhost:3080
ENV
)
```

| Variable                       | Purpose                                                                       |
| ------------------------------ | ----------------------------------------------------------------------------- |
| `POSTGRES_PASSWORD`            | Hexadecimal password for PostgreSQL and its internal connection URL.          |
| `SESSION_SECRET`               | Random session secret of at least 32 characters.                              |
| `CRON_SECRET`                  | Separate random secret of at least 32 characters for protected job endpoints. |
| `WALLET_ENCRYPTION_KEY`        | Independent 32-byte random key in hexadecimal for saved wallet connections.   |
| `BROADCAST_UNSUBSCRIBE_SECRET` | Independent random secret for new unsubscribe links.                          |
| `APP_URL`                      | Browser-visible origin. Set it to the final HTTPS origin for public access.   |

Add `SFS_IMAGE` to `.env` with that full image reference. Keep one `SFS_IMAGE` assignment in the
file. This pin controls the version of the web, worker, and migration processes together.

Run from the release checkout so Compose reads this project's `.env`. Check for pre-existing
exported variables with the same names, since shell values take precedence. Avoid printing resolved
Compose configuration or secrets in a shared terminal log.

Compose supplies the database and Redis URLs and sets self-hosted mode. Leave optional settings out
for a first install. Only settings passed through by this release's Compose file reach the
containers. See the
[Compose configuration reference](../reference/configuration.md#production-compose).

For an initial local probe, use `http://localhost:3080`. For public access, set `APP_URL` to an
HTTPS origin such as `https://nostr.example.org`, with no path. Point the hostname at your
TLS-terminating reverse proxy on the same host and proxy to `http://127.0.0.1:3080`. Preserve the
original Host, set `X-Forwarded-Proto` to `https` for HTTPS requests, and redirect HTTP to HTTPS.
Expose only the proxy. The web port binds to loopback, and PostgreSQL, Redis, and internal metrics
stay on the Compose network.

Run these from the release checkout. Keep using the same project name for this installation if you
selected one with `COMPOSE_PROJECT_NAME` or `-p`.

```sh
docker compose -f docker-compose.self-host.yml config --quiet
docker compose -f docker-compose.self-host.yml pull
docker compose -f docker-compose.self-host.yml up -d --wait --wait-timeout 180
docker compose -f docker-compose.self-host.yml ps -a
```

PostgreSQL and Redis initialize in named volumes. The one-shot `migrate` container runs
`prisma migrate deploy` and should show `Exited (0)`. The web app starts after migrations, then the
worker starts after the web app is healthy. Wait for `healthy` on both web and worker. The scheduler
needs no seed data. A prebuilt installation requires only the Docker toolchain on the host.

### Build the selected release locally

Use this for source builds and testing. Supply a local, versioned image name as `SFS_IMAGE` in
`.env` (for example `smartflowsocial-self-host:local`). The small build overlay builds the same
Dockerfile once for all three application services.

```sh
SOURCE_COMMIT="$(git rev-parse HEAD)" docker compose -f docker-compose.self-host.yml \
  -f docker-compose.self-host.build.yml build migrate
docker compose -f docker-compose.self-host.yml up -d --no-build --wait --wait-timeout 180
```

## Verify the installation and sign in

```sh
curl -fsS -H 'Accept: application/json' http://127.0.0.1:3080/healthcheck
docker compose -f docker-compose.self-host.yml exec -T worker \
  wget -q -O /dev/null http://127.0.0.1:3011/metrics
```

The JSON should show `status: ok`, `deploymentMode: self-hosted`, `publisherBackend: internal`,
`nostrReadBackend: internal`, and the checkout SHA in `sourceCommit`. The worker probe should exit
successfully. With a reverse proxy, also request `/healthcheck` and the sign-in page through your
public HTTPS origin before opening access.

Sign in with a NIP-07 browser extension or a NIP-46 remote signer. Approve sign-in and sign posts in
your signer. Keep your Nostr private key there. The app stores the signed event, and the worker
sends it to the configured relays when due. Compose and HTTP probes verify process startup. Relay
delivery requires acknowledgement from the intended relay. Diagnose real delivery from the post's
relay results and worker logs. Use the existing
[self-host acceptance exercise](./self-host-smoke.md) only with disposable keys and an isolated
relay when validating a test event.

## Optional media and integrations

For uploads, add `STORAGE_ACCESS_KEY`, `STORAGE_SECRET`, `STORAGE_REGION`, and `STORAGE_BUCKET` to
`.env` for an S3 bucket you operate. The application uploads private objects. Set `STORAGE_CDN_URL`
to an HTTPS base URL that can serve those objects, preserving object keys, when media must be
reachable by other Nostr clients. Use credentials scoped to your bucket and run the Compose start
command again after changing the settings. If your account already has an explicit Blossom provider,
select **Server object storage** in **Settings → Media**. See
[storage configuration](../reference/configuration.md#storage-configuration).

Publishing and read processing are built in. Redis caches Nostr reads. The core scheduler works
without an account on any external service. Local software features, including detailed Analytics,
linked accounts, bulk scheduling, and campaign tools, work without a subscription. Platform
commission is 0%. Operators can set per-installation limits with the existing `SELF_HOSTED_MAX_*`
settings. Connect an NWC wallet in **Settings → Payments**. Campaign payout history stays with the
campaign.

Managed Blossom storage and managed Blastr relay fan-out require their respective hosted
entitlements. To use your own Blastr, set `BLASTR_ADMIN_URL` to its HTTPS base URL and supply
`BLASTR_ADMIN_API_TOKEN`. SmartFlowSocial uses the WebSocket on that same service. See the
[configuration reference](../reference/configuration.md) for the available settings.

A compatible Blossom provider can also be chosen in **Settings → Media**. The optional
[SmartFlowSocial Blossom gateway](https://github.com/smartflowsocial/smartflowsocial-blossom) has a
separate deployment. Its private callback configuration is outside the standard Compose file.

### Analytics and Nostr reads

By default, the app uses the public NostrMash HTTP API and its compatibility WebSocket, with public
Primal Cache WebSockets as fallback for supported profile, thread, and engagement-count reads. Some
features can also read directly from configured relays. To use your own providers, set
`NOSTRMASH_BASE_URL`, `NOSTRMASH_WS_URL`, or `PRIMAL_UPSTREAM_URLS` in the Compose `.env` and repeat
the Compose start command to apply the environment.

| Data                                                                                                    | Source and availability                                                                                                     |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Queue activity, publish attempts, relay acknowledgements, saved observations and archives               | Stored locally. Reports reflect the data the installation has collected.                                                    |
| Profiles, note and thread data, engagement counts                                                       | NostrMash first. Supported paths fall back to Primal Cache or direct relay reads.                                           |
| Weekly evidence, author catalog and history, follower activity, content comparisons and relay sightings | Use the corresponding NostrMash endpoints and their coverage. Primal fallback cannot supply these native NostrMash reports. |
| Top Accounts and restricted relationship evidence                                                       | Require operator-provided credentials for a provider that enables the requested capability.                                 |

Set `NOSTRMASH_API_TOKEN` only if your configured provider requires general API authentication. Top
Accounts is available when you configure a `NOSTRMASH_CREATOR_ANALYTICS_TOKEN` issued by your
provider. Eligibility checks that need witness verification use a separate
`NOSTRMASH_RELATIONSHIP_WITNESS_TOKEN`. Keep credentials server-side. Subscription status does not
grant access to either restricted service.

Open **Analytics** to start collection for the selected account. Missing upstream coverage is shown
as unavailable or partial. Existing local history remains available, and accounts that have not
visited Analytics recently pause background collection. A missing witness capability can prevent
running a campaign that requires verified relationship eligibility.

## Backups and upgrades

Keep both named volumes. PostgreSQL holds application records, including schedules. Redis holds job
state and cached data. Keep signed posts, secrets, and backup files private. Back up any external
media bucket separately, and record the release, Compose project name, custom overrides, and
reverse-proxy configuration. Store the complete backup securely off-host.

During a maintenance window, stop writers before capturing PostgreSQL and the Redis data directory.
This keeps both snapshots at the same point in the deployment. Run this from the installation
directory with the usual Compose project name:

```sh
(
  set -eu
  umask 077
  : "${SFS_AGE_RECIPIENTS:?set the path to your public age recipients file}"
  : "${SFS_ENCRYPTED_BACKUP:?set the output path on trusted local storage}"
  backup_dir=$(mktemp -d "${TMPDIR:-/tmp}/smartflowsocial-backup.XXXXXXXX")
  trap 'unlink "$backup_dir/.env" 2>/dev/null || true
        unlink "$backup_dir/smartflow.dump" 2>/dev/null || true
        unlink "$backup_dir/redis.tar" 2>/dev/null || true
        unlink "$backup_dir/recovery.tar" 2>/dev/null || true
        rmdir "$backup_dir"' EXIT
  docker compose -f docker-compose.self-host.yml stop web worker
  docker compose -f docker-compose.self-host.yml exec -T postgres \
    pg_dump -U smartflow -d smartflow -Fc > "$backup_dir/smartflow.dump"
  docker compose -f docker-compose.self-host.yml stop redis
  redis_container=$(docker compose -f docker-compose.self-host.yml ps -aq redis)
  docker cp "$redis_container:/data/." - > "$backup_dir/redis.tar"
  cp .env "$backup_dir/.env"
  # Fail on a tar error as well as an encryption error.
  tar -C "$backup_dir" -cf "$backup_dir/recovery.tar" smartflow.dump redis.tar .env
  (set -C; age --encrypt -R "$SFS_AGE_RECIPIENTS" < "$backup_dir/recovery.tar" > "$SFS_ENCRYPTED_BACKUP")
)
```

Use [age](https://github.com/FiloSottile/age) with a recipient whose recovery identity is kept
separately from the archive and source host. Choose a local temporary filesystem you trust. Off-host
transfer should use only the completed, encrypted archive. After a failure, discard any incomplete
encrypted output and inspect the exit status. If you are only taking a backup, bring the stack back
up with the current release and verify both services.

Choose a maintenance window and read the target
[release notes](https://github.com/smartflowsocial/smartflowsocial/releases). Keep the original web
and worker stopped from backup until cutover. Fetch and switch to the chosen stable tag in the same
checkout and Compose project:

```sh
git fetch origin tag "$tag"
git switch --detach "$tag"
```

Preserve the named volumes, `.env`, the project name, custom mounts, and media configuration. Before
switching to the wallet-key maintenance release, add the two new secrets to `.env` using independent
random values. Keep the existing session secret during the first transition. Follow the
[wallet migration and recovery procedure](../operations/wallet-key-cutover.md). Then replace the
application image pin. Switch from a source build to prebuilt images by setting `SFS_IMAGE` to the
official tag and digest and using the pull and startup commands. The migration must exit
successfully before the new web or worker starts. Review its logs and both health checks before
opening traffic.

When upgrading to v1.0.7 or later from v1.0.6 or earlier, stop every old web and worker process that
uses this database before running migrations. The migration drops the saved remote-signer profile
column, which older builds still query. Keep your browser's remote signer connections and existing
installation secrets. Earlier backups can contain pairing material. Protect those backups and revoke
obsolete connections in the signer app, since the migration cannot revoke them.

Run one worker against the production state during cutover. Keep relay and wallet egress blocked
when rehearsing on a copy or restoring an older snapshot, then reconcile signed pending jobs before
reopening access. Compose's `down` keeps named volumes. The `-v` flag deletes them. If a rollback
crosses an incompatible schema or job format change, restore the matching pre-upgrade backup and
release.

### Restore to a fresh project

Rehearse on an isolated Docker host with relay and payment egress blocked. Restored job state can
contain already-signed events and pending payment work. Use an empty set of volumes, the same
release as the backup, and the backed-up `.env`. Restore any media and proxy configuration before
opening traffic. Decrypt the archive only on trusted isolated storage with the separately held age
identity and delete the extraction after recovery. These commands assume that `backup_dir` points to
the chosen backup and that the restored `.env` is already in place with mode 600:

```sh
docker compose -f docker-compose.self-host.yml up -d --wait postgres
docker compose -f docker-compose.self-host.yml exec -T postgres \
  pg_restore -U smartflow -d smartflow --exit-on-error --no-owner < "$backup_dir/smartflow.dump"
docker compose -f docker-compose.self-host.yml run --rm --no-deps -T --user root redis \
  sh -ec 'tar -xf - -C /data && chown -R redis:redis /data' < "$backup_dir/redis.tar"
```

Then run the normal startup and health checks for that release. For production recovery, review the
restored schedules and pending jobs before allowing outbound traffic.

### Upgrading an older Compose installation

Older versions initialized PostgreSQL with the password `smartflow`. With an existing database
volume, initially set `POSTGRES_PASSWORD` to the database user's current password. Changing this
variable alone does not change a password inside an initialized volume. With web and worker stopped,
use the PostgreSQL `\password smartflow` command to set a fresh hexadecimal password, update `.env`,
and start the stack again.

## Troubleshoot startup

```sh
docker compose -f docker-compose.self-host.yml ps -a
docker compose -f docker-compose.self-host.yml logs --tail=100 migrate web worker
docker compose -f docker-compose.self-host.yml logs --tail=100 postgres redis
```

- **Build fails:** check Docker disk space and reachability of container and package registries.
  Retry the build if a registry or download timed out.
- **Port 3080 is already in use:** identify the listener and check for an existing installation
  before changing anything. Use a separate host for a second standard stack.
- **Database authentication or migration fails:** check the one-shot migration log and confirm that
  the project uses the intended PostgreSQL volume and matching password. Preserve the volumes and
  back up data before attempting repairs.
- **Web or worker stays unhealthy:** check the corresponding container log and its dependencies. If
  local health succeeds and public sign-in fails, check `APP_URL`, HTTPS, and proxy headers.

See [common issues](../troubleshooting/common-issues.md) and
[GitHub Discussions](https://github.com/smartflowsocial/smartflowsocial/discussions) for more help.
Redact secrets and account identifiers from logs you share.

## Native server packages

Umbrel and StartOS are separate qualification targets. The
[native package qualification guide](./native-packages.md) records their status and test plan.

## Other setups

- [Local development quickstart](./quickstart.md) for a host Node.js toolchain and hot reload.
- [Deployment and operations](../guides/deployment.md) for advanced deployments and the managed
  release workflow.
