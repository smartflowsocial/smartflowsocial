# SmartFlowSocial repository instructions

- Start integration work from canonical `develop` and target development and dependency PRs there.
  Required CI and resolved review conversations gate merges. Coolify deploys `develop` to staging.
- For ordinary releases, verify staging and open a `develop` to `main` PR with a merge commit.
  Follow [the release workflow](docs/releases/release-validation.md) to publish the version from
  `main` after CI succeeds. Authorized agents may publish and monitor routine releases.
- Preserve the locked dependency audit, branch and tag protections, deployment credentials, and
  separately governed feature activation holds. Escalate destructive migrations, policy changes, and
  production incidents that require a trade-off.
