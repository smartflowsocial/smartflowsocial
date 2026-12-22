# SmartFlowSocial repository instructions

- Start feature, fix, maintenance, security, dependency, and documentation branches from the current
  canonical `develop`. Submit every integration PR to `develop`.
- Use the required CI checks and resolve review conversations. Keep the full locked dependency audit
  and advisory expiry enforcement. Development merges trigger Coolify staging.
- Promote production only through a merge commit from `smartflowsocial/smartflowsocial:develop` into
  `main`. Once the assigned work and staging qualification pass, agents may open the release PR, run
  [Release validation](docs/releases/release-validation.md), and monitor production.
- Preserve protected branches, the release workflow's trust boundary, and deployment settings. Carry
  production fixes through `develop` and keep rollout flags and credentials within their separately
  approved activation policy. Escalate production incidents requiring a trade-off, risky database
  operations, major infrastructure changes, and changes to release or security policy.
