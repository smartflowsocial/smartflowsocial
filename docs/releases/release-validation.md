# Staging and production releases

Development and dependency PRs usually target `develop`. Required CI includes frozen installation,
the full locked dependency audit, migration and Docker boot checks, Cypress, and hosted and
self-hosted acceptance. Coolify deploys `develop` to staging automatically. For a release, verify
that the **Staging deployment smoke** check passed on the candidate SHA and exercise the change's
affected paths. Keep restricted feature activation settings within their existing decisions.

## Publish from main

1. Set the next version in `package.json` before the release PR. Production accepts stable `vX.Y.Z`
   releases and `vX.Y.Z-rc.N` prereleases. Set the GitHub prerelease flag for a release candidate.
   Published tags are immutable. Pick an unused version.
2. Open the usual `develop` to `main` PR. Use a merge commit and wait for CI. After merge, check the
   full release commit on `main` and confirm that the required checks pass on that commit. For a
   standard promotion, the merge tree should match the staged candidate.
3. Publish the release from the exact qualified commit. For example, from a checkout of the merge
   commit, with the stable package version and prepared release notes:

   ```sh
   tag="v$(node -p 'require("./package.json").version')"
   node scripts/prepare-release-tag.mjs --tag "$tag"
   gh release create "$tag" --target "$(git rev-parse HEAD)" --latest --notes-file release-notes.md
   ```

4. Follow **Deploy published release** in Actions. Check the exact running revision, deployment
   health, restart counters, logs, and live behavior. Record the deployment on the release or PR.
   Bring the production merge into `develop` through an integration PR when needed.

Repository write access lets authorized agents create a release. The version tags cannot be moved or
deleted, and new releases are immutable. Production uses a resource-scoped Coolify API credential
from the main-only `production-release` environment. Coolify's push trigger and PR previews are
disabled for production. The workflow validates the published release, tag, package version and CI,
then pins the deployment to that commit. Coolify builds the image from this pinned source and
retains prior Docker images for rollback.

Publish with an authenticated agent's `gh` session for automatic event delivery. Automations that
publish using Actions' `GITHUB_TOKEN` must also dispatch `release-deploy.yml` on `main` with the
published release's numeric `release_id` and an `actions: write` token. Both paths use the same
validation and replay protection.

For an incident pause or rollback see the
[deployment guide](../guides/deployment.md#hosted-staging-and-production-rollback).

## Publish production container images

The same **Deploy published release** workflow reads the immutable stable release and checks the
exact commit and its CI. It builds the production Dockerfile on native Linux AMD64 and ARM64
runners. Each architecture must pass the production Compose smoke with its pushed image digest,
including Prisma migrations, web and worker startup, and a Sharp transform. Release candidates skip
image publication. Hosted deployment still follows its existing Coolify verification.

The workflow publishes `ghcr.io/smartflowsocial/smartflowsocial:vMAJOR.MINOR.PATCH` as an OCI index
after both architecture jobs pass. It never replaces an existing version. Copy the index and
architecture digests from the **Publish stable OCI index** summary. On the first publication, a
GitHub package admin must set the
[GHCR package visibility](https://github.com/orgs/smartflowsocial/packages/container/smartflowsocial/settings)
to Public. Then rerun the failed verification job and confirm an anonymous pull. The immutable
application release and tag stay in place.

Use the version and index digest for each native wrapper, then run its platform qualification
procedure. Publish the Umbrel store update or signed StartOS artifact only after that platform has
passed qualification.
