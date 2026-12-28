# Security Policy

## Supported Versions

Use the current stable release recommended by the
[production self-hosting guide](./docs/getting-started/installation.md). Security fixes land through
`develop` and `main` and ship in a new
[published release](https://github.com/smartflowsocial/smartflowsocial/releases). Upgrade to that
release when a fix ships. Older tags do not receive backports.

## Reporting a Vulnerability

We take security vulnerabilities seriously. If you discover a security vulnerability, please follow
these steps:

### 1. **Do NOT** open a public GitHub issue

- Security vulnerabilities should be reported privately to prevent exploitation

### 2. Report privately

- Message us on Nostr at `npub1ckqlguq0htvs3smwy8pl5uwmfas0h208p7p8hs92ghaurgkmzzrsw3vlh0`, or open
  a
  [private GitHub security advisory](https://github.com/smartflowsocial/smartflowsocial/security/advisories/new)
- Include:
  - Description of the vulnerability
  - Steps to reproduce
  - Potential impact
  - Suggested fix (if any)

### 3. Response timeline

This is a single-maintainer public-domain project. There is no paid support desk and no guaranteed
clock.

- **Initial response**: best effort, usually within a few days
- **Status update**: when there is something new to say
- **Resolution**: depends on severity, and on whether a fix can ship without a history rewrite or a
  production change that needs the owner's approval

### 4. Disclosure policy

- We will work with you to resolve the issue before public disclosure
- We will credit you in the security advisory (if desired)
- We will coordinate disclosure timing with you

## Security Best Practices

When using SmartFlowSocial:

1. **Keep dependencies updated**: Run `pnpm audit` regularly
2. **Use strong secrets**: Generate strong `SESSION_SECRET` values
3. **Enable HTTPS**: Always use HTTPS in production
4. **Review permissions**: Limit database user permissions
5. **Monitor logs**: Regularly review application logs for suspicious activity

## Security Updates

For the December 2026 sign-in issue, upgrade every application replica to v1.0.3 or a later
qualified stable release. Use the existing installation's upgrade procedure and confirm that
database migrations complete. The upgrade revokes active legacy sessions and rejects legacy sign-in
challenges. Ask users to reload the sign-in page and authenticate again. Keep the existing
`SESSION_SECRET`. SmartFlowSocial also uses it to decrypt stored integration credentials.

Verify the running revision after the upgrade. A browser with a session from before the upgrade
should be sent to sign-in when opening a protected page. Keep the previous application artifacts for
incident records and avoid rolling back to an affected version with public access enabled.

[Published security advisories](https://github.com/smartflowsocial/smartflowsocial/security/advisories).

Operator checklist: [Production security checklist](./docs/guides/production-security-checklist.md).

Dependency decisions: [Dependency advisories](./docs/security/dependency-advisories.md).

---

**Thank you for helping keep SmartFlowSocial secure!**
