# Release validation and production promotion

Coolify deploys merged `develop` commits to staging. Open a release PR from the canonical
`smartflowsocial/smartflowsocial:develop` branch into `main`. Keep it current with `main`. After a
production merge, synchronize `main` ancestry into `develop` through an integration PR. Resolve any
conflicts before staging qualification. The release PR uses a merge commit.

## Qualify and accept a candidate

1. Wait for the `develop` push jobs to finish. Check staging `/healthcheck` for the full build
   revision and verify the corresponding running container and image ID in Coolify. Record the image
   ID, deployment log, health, and restart count on the release PR. Verify sign-in and signed-out
   redirects. For runtime, dependency, or boot changes, include a steady-state observation and the
   synthetic browser results.
2. Keep the versioned-audience and Social Graph Integrity settings within their separate activation
   decisions. Review the migration plan and identify the qualified production rollback image.
3. The project owner dispatches **Release validation** on the protected `release-policy-v3` branch.
   Enter the full `candidate_sha`, `promotion_pr`, observed `staging_image_id`, and
   `approve-release` as `owner_approval`. This authorizes promotion if the remaining checks pass.
   Isolated validation leaves `promotion_pr` and `owner_approval` empty.
4. The workflow qualifies clean-room acceptance, production CSP in Cypress, and Self-host Compose.
   It verifies the current PR identity, successful push jobs on the staging candidate, live staging
   health and the GitHub merge tree. A new `develop` revision or a rerun invalidates the dispatch.
   When qualified, only the repository release App records the trusted promotion check on the PR
   head and GitHub test merge commit. The App merges the accepted SHA through GitHub’s PR API. Its
   PR-only access blocks direct ref updates.

## Trust boundary and operation

The protected policy branch is frozen, and the `release-approval` environment is limited to that
branch. The private release App's workload federation policy trusts this repository, the exact
policy branch, `.github/workflows/release-validation.yml`, and `workflow_dispatch`. The privileged
job checks out only the protected policy revision. Candidate build jobs run with read-only tokens
and disposable services. The App has PR-only access through the branch update restriction. All other
`main` rules still apply to the App.

GitHub Free supports repository rulesets. Organization required workflows are unavailable for this
organization. Repository administrators with ruleset and App administration access govern the policy
itself. Keep access for both limited to the project owner.

Coolify currently builds the staging and production Dockerfile deployments separately. The owner
attests the staging Docker image ID, while the gate checks a fresh live staging revision and an
identical production merge tree. The Docker IDs are local to the deployment server. Configure
digest-based registry promotion and a trusted running-image observation before claiming that
production runs the same immutable artifact. On the production Coolify application use
deploy-on-push for canonical `main` and keep PR previews disabled. The rollback runbook covers
pausing and restoring the trigger during incident recovery.

See the [deployment guide](../guides/deployment.md) for rollback.
