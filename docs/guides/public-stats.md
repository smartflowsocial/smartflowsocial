# Public stats

The hosted app exposes aggregate publishing numbers and opted-in profile pictures for the marketing
site.

## Endpoints

- `GET /api/public/stats` returns counts and up to 48 people who published in the last 30 days.
  Cached for 15 minutes. Hosted installations enable this by default and can disable it with
  `PUBLIC_STATS_ENABLED=false`. Self-hosted installations can enable their own stats with
  `PUBLIC_STATS_ENABLED=true`.
- `GET /api/public/avatar/:npub` serves a 96px copy of that account's public picture. Accounts with
  "Show my picture" turned off get a 404, and the cached image is deleted when they turn it off.

When public stats are enabled, pictures are shown unless the account turns them off. The dashboard
shows a notice, and Settings has the switch under General.

`LANDING_STATS_ORIGINS` adds extra browser origins allowed to read `/api/public/stats`
(comma-separated). `https://smartflow.social` is allowed by default.

Counts are totals across every account. Nothing in the payload is per account except the public name
and picture of people who have not opted out.
