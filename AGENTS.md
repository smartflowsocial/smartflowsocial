# SmartFlowSocial repository instructions

- Start integration work from canonical `develop` and target development and dependency PRs there.
  Required CI and resolved review conversations gate merges. Coolify deploys `develop` to staging.
- For ordinary releases, verify staging and open a `develop` to `main` PR with a merge commit.
  Follow [the release workflow](docs/releases/release-validation.md) to publish the version from
  `main` after CI succeeds. Authorized agents may publish and monitor routine releases.
- Preserve the locked dependency audit, branch and tag protections, deployment credentials, and
  separately governed feature activation holds. Escalate destructive migrations, policy changes, and
  production incidents that require a trade-off.

## Deploying a self-hosted installation

- Use the latest qualified stable tag and its
  [production Compose guide](docs/getting-started/installation.md). Inspect the host, existing
  Compose project, ports, and volumes before making changes. Prefer the public GHCR image with the
  exact release tag and OCI index digest when available. Use the same release's source-build
  instructions when it predates image publication.
- Keep PostgreSQL, Redis, and internal metrics private. Use HTTPS for public access. Generate server
  credentials securely and preserve existing secrets, volumes, media, schedules, and jobs. Back up
  before upgrades. On an existing installation, avoid `docker compose down -v` and other destructive
  commands.
- Never request, log, or persist the user's Nostr private key. Keep optional integrations off unless
  requested. Avoid synthetic events on public relays, and obtain explicit authorization before
  making any real Lightning payment.
- Diagnose startup with the migration, web, and worker logs. Verify all three before reporting
  success. Report the exact release, service health, URL, and any remaining signer, proxy, or
  operator actions. Process health alone does not establish Nostr delivery.
