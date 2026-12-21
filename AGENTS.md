# SmartFlowSocial repository instructions

- Start feature, fix, maintenance, security, dependency, and documentation branches from the current
  canonical `develop`. Submit every integration PR to `develop`.
- Use the required CI checks and resolve review conversations. Keep the full locked dependency audit
  and advisory expiry enforcement. Development merges trigger Coolify staging.
- Promote production only through a merge commit from `smartflowsocial/smartflowsocial:develop` into
  `main`. The project owner accepts the exact staging revision through
  [Release validation](docs/releases/release-validation.md).
- Preserve protected branches, the release workflow's trust boundary, and deployment settings. Carry
  production fixes through `develop` and keep rollout flags and credentials within their separately
  approved activation policy.
