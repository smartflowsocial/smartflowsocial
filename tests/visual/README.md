# Browser qualification

The Browser qualification workflow builds the exact PR base and head. It seeds a disposable hosted
workspace, uses the production server and routes Nostr reads to loopback. The fixture clock is fixed
across server rendering and browser interactions. The app worker stays off. Browser traffic is
limited to the loopback server and the fixture never publishes or pays. The separate Playwright
dependency lock pins the browser revisions and accessibility scanner.

Each artifact contains a viewport screenshot and JSON with the application commit, route, fixture,
browser, viewport, theme, screenshot digest, CSP findings, and serious or critical axe findings. The
comparison lists changed screenshots for review and fails on new serious or critical violations.
Both images must be available for a comparison. Existing findings stay visible in the evidence.
Cypress continues to cover product workflows and release qualification.

For the mobile settings select, Firefox captures the expanded listbox and checks that Escape
restores focus before running axe on the closed document. The Linux Firefox renderer crashes during
axe scans of that expanded listbox. Chromium and WebKit audit the expanded listbox and check hidden
focus across the document. The artifact records the audit scope, which must match for both
revisions.

## Run locally

Use the isolated PostgreSQL and Redis settings in the workflow. Apply migrations and create the
synthetic session with the existing Cypress fixture script. Use the `freeze-fixture-clock.mjs`
preload shown in the workflow when seeding data and starting the production build. Start
`serve-lookup-fixture.mjs` as the loopback NostrMash HTTP source for the reply sheet fixture. Pass
the session cookie by environment variable and the exact application SHA as `VISUAL_COMMIT`. Do not
record the cookie in the evidence.

```sh
cd tests/visual
pnpm install --ignore-workspace --frozen-lockfile
pnpm exec playwright install chromium firefox
pnpm test
```

The hosted matrix includes Playwright WebKit. Tests run through a loopback TLS proxy so browsers can
enforce the same production CSP, including HTTPS resource upgrades. The browser accepts the
disposable fixture certificate only for this loopback origin. These results qualify Playwright
WebKit. Native Safari qualification is separate.
