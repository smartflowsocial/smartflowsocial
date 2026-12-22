# Release validation and production promotion

Merge development and dependency PRs into canonical `develop`. Coolify automatically deploys the
result to staging. Group related changes as needed, and open a ready PR from canonical `develop` to
`main` when the staged work is ready to ship. Keep `main` in the candidate's ancestry.

## Run a routine release

1. Review the complete release diff, including migrations and activation settings. Keep versioned
   audience and Social Graph Integrity within their existing activation decisions. Wait for staging
   deployment and the required CI on the current `develop` commit and release PR.
2. An authorized coding agent or maintainer starts **Release validation** on the protected policy
   ref. The only input is the release PR number.

   ```sh
   gh workflow run release-validation.yml --ref release-policy-v4 -f promotion_pr=123
   ```

3. The workflow reads the current PR head, CI, and running staging image. It requires a successful
   Coolify deployment, at least five minutes of container uptime, a healthy web and worker, zero
   restarts and startup errors, and live sign-in, CSP, plans, and signed-out navigation. Isolated
   jobs run production CSP in Cypress, clean-room self-host acceptance, and Self-host Compose.
4. The Release App rechecks the exact PR head, test merge tree, staging deployment and image. It
   posts the required trusted check and merges with the expected head SHA. A changed candidate,
   replacement container, failed check, or paused production trigger stops the run. Start a fresh
   run after resolving the blocker.
5. Follow the automatic production deployment. Verify its revision, health, restart counters,
   application logs, and live functionality. Record the deployment and observation on the PR. Bring
   the production merge into `develop` through an ancestry-preserving integration PR before the next
   release.

Reserve owner decisions for destructive or high-risk database operations, major infrastructure
changes, unresolved incidents requiring a trade-off, restricted feature activation, and release
policy or security changes. Use the
[deployment guide](../guides/deployment.md#hosted-staging-and-production-rollback) to pause
production deployments or roll back to a retained qualified image.

## Trust boundary

`main` requires the Release App's check and grants that App PR-only update access. The ordinary PR,
CI, conversation, deletion, and force-push rules still apply. The private App exchanges GitHub OIDC
only for a fresh dispatch of this workflow on the frozen policy branch. The `release-promotion`
environment is limited to that branch and has no required reviewers. GitHub requires repository
write access to dispatch. The privileged job checks out the frozen policy. Candidate build jobs have
read-only tokens, isolated services, and no deployment credentials.

The staging observer uses a pinned SSH host key and a dedicated forced-command credential. The
root-owned `scripts/observe-release-host.sh` installation reads fixed Coolify resources and bounded
Docker liveness metadata. The staging observer can only emit the fixed JSON response. A release
candidate's required CI workflow definitions must match the frozen policy. A change to those
definitions needs a reviewed policy update before it can promote.

GitHub Free supports repository rulesets. Organization required workflows are unavailable for this
organization. Repository and App administrators manage the frozen policy, environment, and App
federation configuration. For a policy change, install and freeze a new ref, pin its environment and
OIDC trust, prove the replacement, then revoke trust in the old ref.

Coolify independently builds the staging and production images from the qualified source tree. The
recorded image ID identifies the running staging image on the deployment host. Production uses
deploy-on-push from canonical `main` with PR previews disabled.
