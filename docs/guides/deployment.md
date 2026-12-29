# Deployment guide

Use the [production Compose installation](../getting-started/installation.md) for self-hosting. It
covers release selection, secrets, migrations, web and worker startup, HTTPS, and storage. Follow
its [backup and recovery instructions](../getting-started/installation.md#backups-and-upgrades)
before changing an existing installation. Use the
[local development quickstart](../getting-started/quickstart.md) for source work.

## Advanced deployments

If you operate your own process manager, build from the selected release. Use the Node.js version in
that release's `.nvmrc` and the pnpm version in `package.json`. Provide PostgreSQL, Redis, random
`SESSION_SECRET` and `CRON_SECRET` values of at least 32 characters, and the HTTPS origin in
`APP_URL`. See the [configuration reference](../reference/configuration.md).

After installing from the frozen lockfile and building, run `pnpm exec prisma migrate deploy` before
starting the application. The web server leaves migrations to the deployment command. `pnpm start`
supervises both web and worker. If your process manager supervises them independently, use
`pnpm start:server` and `pnpm start:worker` instead. Keep metrics endpoints private and use the
[production security checklist](./production-security-checklist.md).

## Hosted staging and production rollback

Coolify builds staging on pushes to `develop`. Production uses the exact commit from an eligible
published GitHub release. The [release workflow](../releases/release-validation.md) pins the
production revision and checks health after Coolify finishes. Production push deployments and PR
previews stay disabled.

For an incident pause, set `PRODUCTION_RELEASES_ENABLED=false` in the GitHub `production-release`
environment and cancel a queued superseding replacement in Coolify if needed. In the production
application's **Rollback** tab, choose the last qualified retained image using its commit. Verify
the running revision, health, restart count, sign-in CSP, and signed-out navigation. Leave additive
schema changes in place and verify worker compatibility with pending jobs. Apply forward source
fixes through `develop` and publish a new version after the recovery checks. Set the environment
variable back to `true` for the recovery release.

The Coolify release credential has Read, Write, and Deploy on the production application only.
Rotate it using the same scope and replace `COOLIFY_RELEASE_TOKEN` in `production-release`.
Production stays pinned to its last requested commit, so any recovery build should explicitly verify
the source revision before enqueueing.

The December 2026 staging migration bridge records four already-applied, byte-identical relationship
migrations under their canonical names. Run `scripts/reconcile-staging-migration-history.sql` once
against staging before the reconciled rollout. Rehearse on an isolated database first. Keep the
staging journal aliases while the previous staging image remains available for rollback. Prisma
`migrate deploy` tolerates those retained aliases. `migrate status` can report them as
database-only.
