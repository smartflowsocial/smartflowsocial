# SmartFlowSocial Documentation

<div align="center">

Open-source Nostr publishing toolkit for scheduling, analytics, and Lightning-powered giveaways and
contests.

[Quick Start](#-quick-start) • [Guides](#guides) • [Reference](#reference) • [Examples](#examples) •
[Troubleshooting](#troubleshooting)

</div>

---

## 🚀 Quick Start

**New to SmartFlowSocial?** Choose your path:

### Use the hosted service

1. **[Hosted Quick Start](./getting-started/hosted.md)** - Log in and schedule your first post
2. **[Posting Guide](./guides/user-guides/posting.md)** - Create and schedule posts
3. **[Calendar Guide](./guides/user-guides/calendar.md)** - Visual scheduling

### Self-host SmartFlowSocial

- [Docker Compose production installation](./getting-started/installation.md)
- [Umbrel Community App Store](https://github.com/smartflowsocial/smartflowsocial-umbrel)
- [StartOS signed packages and sideloading](https://github.com/smartflowsocial/smartflowsocial-startos#install-from-github-releases)
- [Core concepts](./getting-started/concepts.md)

### For Developers

1. **[Local development quickstart](./getting-started/quickstart.md)** - Set up your development
   environment
2. **[Architecture Overview](./getting-started/architecture.md)** - System design and patterns
3. **[Development Guide](./guides/developer-guide.md)** - Building and contributing

### For DevOps

1. **[Deployment Guide](./guides/deployment.md)** - Production deployment
2. **[Operations Guide](./guides/operations.md)** - Monitoring and maintenance
3. **[Configuration Reference](./reference/configuration.md)** - All configuration options

---

## 📚 Documentation Structure

### Getting Started

Essential guides for new users and developers.

| Guide                                                   | Description                | Time      |
| ------------------------------------------------------- | -------------------------- | --------- |
| [Quick Start](./getting-started/quickstart.md)          | Local scheduler setup      | 30–60 min |
| [Self-host smoke](./getting-started/self-host-smoke.md) | Prove a scheduled publish  | 30–60 min |
| [Installation](./getting-started/installation.md)       | Production Compose setup   | 30–60 min |
| [First Steps](./getting-started/first-steps.md)         | Your first 30 minutes      | 30 min    |
| [Core Concepts](./getting-started/concepts.md)          | Understanding the system   | 20 min    |
| [Architecture](./getting-started/architecture.md)       | System design and patterns | 45 min    |

### Guides

Comprehensive guides organized by role and topic.

#### User Guides

- [Posting Guide](./guides/user-guides/posting.md) - Create and schedule posts
- [Calendar Guide](./guides/user-guides/calendar.md) - Visual scheduling
- [Engagement Guide](./guides/user-guides/engagement.md) - Track interactions
- [Broadcasts Guide](./guides/user-guides/broadcasts.md) - Send targeted DM campaigns
- [Contests Guide](./guides/user-guides/contests.md) - Run ranked contests and payouts
- [Posting Guide](./guides/user-guides/posting.md#templates) - Templates (included in posting guide)
- [Payments Guide](./guides/user-guides/payments.md) - Subscription management
- [Giveaways Guide](./guides/user-guides/giveaways.md) - Create and manage giveaways
- [Multi-Account Guide](./guides/user-guides/multi-account.md) - Manage multiple accounts
- [Settings Guide](./guides/user-guides/settings.md) - Complete settings configuration
- [Engagement Guide](./guides/user-guides/engagement.md#searching-for-events) - Search for events
  (included in engagement guide)
- [Assets Management Guide](./guides/user-guides/assets.md) - Manage uploaded assets
- [Search Guide](./guides/user-guides/search.md) - Search
- [Templates Guide](./guides/user-guides/templates.md) - Templates

#### Developer Guides

- [Developer Guide](./guides/developer-guide.md) - Development workflow
- [Testing Guide](./guides/testing.md) - Testing strategies and patterns
- [Contributing Guide](../CONTRIBUTING.md) - How to contribute
- [API Development](./guides/api-development.md) - Building API endpoints

#### Operations Guides

- [Deployment Guide](./guides/deployment.md) - Production deployment
- [Operations Guide](./guides/operations.md) - Monitoring and maintenance
- [Internal Nostr read cache](./operations/internal-nostr-read.md) - Profiles, threads, and
  fallbacks
- [Security Guide](./guides/security.md) - Security best practices

### Reference

Complete reference documentation.

- [API Reference](./reference/api.md) - All API endpoints
- [Configuration](./reference/configuration.md) - Environment variables and config
- [Feature Coverage Matrix](./reference/feature-coverage-matrix.md) - Feature-to-doc coverage index
- [Database Schema](./reference/database-schema.md) - Data models
- [Nostr Integration](./reference/nostr.md) - Nostr protocol details
- [Error Codes](./reference/error-codes.md) - Complete error code reference
- [Plan Features](./reference/plan-features.md) - Subscription plans and features
- [Performance](./reference/performance.md) - Performance reference
- [Admin metrics](./reference/admin-metrics.md) - Admin metrics
- [Auth signer architecture](./reference/auth-signer-architecture.md) - Signer structure
- [Auth signer reconnect](./reference/auth-signer-reconnect.md) - Reconnect behavior
- [Primal self-hosted](./reference/primal-self-hosted.md) - Self-hosted cache notes
- [Posts submodules](./reference/posts-submodules.md) - Post module map
- [Icon semantics](./reference/icon-semantics.md) - Icon meanings
- [Coverage gap tracker](./reference/coverage-gap-tracker.md) - Doc coverage gaps
- [App lib audit](./reference/app-lib-audit.md) - Library audit notes
- [Suppressions audit](./reference/suppressions-audit-app.md) - Lint suppression audit

#### Architectural Reference

- [Failure Semantics](./reference/failure-semantics.md) - Failure handling and retry strategy
- [Time Semantics](./reference/time-semantics.md) - Timezone handling and scheduling behavior
- [Threat Model](./reference/threat-model.md) - Security and privacy boundaries
- [Strategic Boundaries](./reference/strategic-boundaries.md) - Product scope and focus
- [User-Facing Guarantees](./reference/user-facing-guarantees.md) - Operational promises
- [Temporal Quick Reference](./reference/temporal-quick-reference.md) - Temporal API usage guide

### Examples

Working code examples and recipes.

- [Code Examples](./examples/code-samples.md) - Common code patterns
- [Integration Examples](./examples/integrations.md) - Third-party integrations
- [Recipes](./examples/recipes.md) - Common use cases
- [Upload route example](./examples/upload-route.example.tsx) - Error-handling sample, not a served
  route

### Tutorials

Step-by-step tutorials for common tasks.

- [Tutorials index](./tutorials/README.md) - Every tutorial, with time estimates
- [Beginner Tutorials](./tutorials/beginner/) - Getting started tutorials
- [Intermediate Tutorials](./tutorials/intermediate/) - Advanced features
- [Advanced Tutorials](./tutorials/advanced/) - Expert-level topics

### Troubleshooting

Help when things go wrong.

- [Common Issues](./troubleshooting/common-issues.md) - Frequently asked questions
- [Error Solutions](./troubleshooting/errors.md) - Error resolution
- [Performance Issues](./troubleshooting/performance.md) - Performance troubleshooting
- [Nostr authentication](./troubleshooting/nostr-authentication.md) - Signer and login failures

### Product notes

- [Contests architecture](./contests-v1-architecture.md)
- [Hosted media policy](./hosted-media-policy.md)
- [Plan limits and upload policy](./plan-limits-and-upload-policy.md)
- [Public stats](./guides/public-stats.md)

### Runbooks and monitoring

- [Performance resilience drills](./runbooks/performance-resilience-drills.md)
- [Plan id cutover](./runbooks/plan-id-cutover.md)
- [Queue SLO dashboard](./monitoring/queue-slo-dashboard.md)
- [Replay runbook](./monitoring/replay-runbook.md)

### Documentation meta

- [Visual aids](./meta/visual-aids-guide.md)
- [Link verification](./meta/link-verification.md)

---

## 🎯 Learning Paths

### I want to...

**Get started quickly** → [Quick Start](./getting-started/quickstart.md) →
[First Steps](./getting-started/first-steps.md) → [Posting Guide](./guides/user-guides/posting.md)

**Deploy to production** → [Installation](./getting-started/installation.md) →
[Deployment Guide](./guides/deployment.md) → [Operations Guide](./guides/operations.md)

**Build a custom feature** → [Architecture](./getting-started/architecture.md) →
[Developer Guide](./guides/developer-guide.md) → [Contributing](../CONTRIBUTING.md)

**Understand how it works** → [Core Concepts](./getting-started/concepts.md) →
[Architecture](./getting-started/architecture.md) → [Nostr Integration](./reference/nostr.md)

**Troubleshoot an issue** → [Common Issues](./troubleshooting/common-issues.md) →
[Error Troubleshooting](./troubleshooting/errors.md)

---

## 📖 Documentation Standards

All documentation follows our [Documentation Style Guide](./meta/style-guide.md) which ensures:

- ✅ Clear, concise writing
- ✅ Working code examples
- ✅ Consistent formatting
- ✅ Regular updates
- ✅ Accessibility compliance

---

## 🔍 Search

Looking for something specific? Use your browser's search (Cmd/Ctrl+F) or check:

- [Common Tasks](./meta/common-tasks.md) - Quick reference
- [Glossary](./meta/glossary.md) - Terminology
- [Common Issues](./troubleshooting/common-issues.md) - Common issues and FAQ

---

## 📝 Contributing to Documentation

We welcome contributions! See our [Documentation Contributing Guide](./meta/contributing.md) for:

- How to write documentation
- Style guidelines
- Review process
- Best practices

---

## 🔗 Quick Links

| Resource                                 | Description             |
| ---------------------------------------- | ----------------------- |
| [Project README](../README.md)           | Project overview        |
| [example.env](../example.env)            | Environment template    |
| [schema.prisma](../prisma/schema.prisma) | Database schema         |
| [Contributing](../CONTRIBUTING.md)       | Code contributing guide |

---

## 📊 Documentation Status

| Section          | Status         | Last Updated |
| ---------------- | -------------- | ------------ |
| Getting Started  | ✅ Complete    | 2026-11-09   |
| User Guides      | ✅ Complete    | 2026-11-09   |
| Developer Guides | ✅ Complete    | 2026-11-09   |
| Reference        | ✅ Complete    | 2026-11-09   |
| Examples         | 🚧 In Progress | 2026-11-09   |
| Troubleshooting  | ✅ Complete    | 2026-11-09   |

---

## 🆘 Need Help?

1. **Check the relevant guide** above
2. **Search troubleshooting** for common issues
3. **Review examples** for code patterns
4. **Open an issue** on GitHub for bugs
5. **Start a discussion** for questions

---

<div align="center">

**SmartFlowSocial Documentation** - Built with ❤️ for the community

[Report Documentation Issue](https://github.com/smartflowsocial/smartflowsocial/issues) •
[Improve This Page](./meta/contributing.md)

</div>
