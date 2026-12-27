# Umbrel and StartOS qualification

Umbrel 2.x and StartOS 0.4.3 are separate qualification targets. A Docker Compose health check
covers the shared application image. Native availability depends on completing the checks below with
the actual platform and package release.

- [Umbrel Community App Store and qualification results](https://github.com/smartflowsocial/smartflowsocial-umbrel)
- [StartOS signed package downloads](https://github.com/smartflowsocial/smartflowsocial-startos/releases)
  and
  [sideloading instructions](https://github.com/smartflowsocial/smartflowsocial-startos#install-from-github-releases)

## Before testing

- Record the upstream immutable application tag, commit, public OCI index digest, both platform
  digests, package revision, host architecture, OS version, and available RAM and storage.
- Use disposable installations, signer keys, and an isolated relay supporting the Nostr read and
  write operations you plan to exercise. For NIP-46 use a reachable isolated signing relay as well.
  Block egress to public relays and payment services. Use test fixtures for wallet behavior.
- Keep the proxy's original host and TLS scheme. In the browser, verify the HTTPS address,
  `window.isSecureContext`, sign-in POSTs from the actual application origin, rejection of a foreign
  origin, and the SmartFlowSocial session's Secure, HttpOnly, SameSite=Lax attributes.

## Platform checks

- **Umbrel:** On Umbrel 2.x, add the candidate community store in the App Store and install the
  package. Confirm that the Umbrel login protects the launch URL and that Umbrel opens the HTTPS app
  port. Install and trust the Umbrel CA through the device UI where required.
- **StartOS:** On StartOS 0.4.3, use **Sideload** in the top navigation with the candidate signed
  `.s9pk`. Verify its signing identity before installation. Start the service and open the exported
  web interface using trusted HTTPS. Inspect the PostgreSQL, Redis, web, and worker checks.

## Application and lifecycle checks

1. Install with default configuration and verify migration output, self-hosted web health, and
   worker health. Check from a separate machine that only the platform-routed web interface is
   accessible. Verify that PostgreSQL, Redis, and the two metrics ports have no external listener.
2. Sign in with a NIP-07 browser extension and with a NIP-46 signer separately. Create a draft,
   queue, template, and scheduled signed post. Capture the selected relay acknowledgement and the
   signed event ID, then verify the post in Analytics. See the
   [existing isolated acceptance exercise](./self-host-smoke.md).
3. Restart the app, then reboot the server. Verify durable state and sign-in continuity. Repeat with
   a newer version while a post is pending. Confirm successful migrations, one publishing worker,
   and one delivered event ID. Check the worker and relay for unexpected delivery attempts.
4. Stop the service and take a platform backup. Confirm that the completed report includes a
   successful SmartFlowSocial backup. Restore on a disposable device using the platform's restore
   flow. Review pending jobs with outbound relay and payment traffic still isolated, then compare
   drafts, queues, session state, and Analytics. Record the platform and package versions.
5. Exercise the core app with empty hosted credentials. Check configured NostrMash reads and a
   supported Primal fallback using test providers, then confirm that optional media, fan-out, and
   Lightning settings remain available without requiring setup.
6. Measure idle and active memory and CPU after startup settles, both with and without a publishing
   job. Record persistent volume size and the installed image footprint separately from build cache
   and peak build use. Repeat on each supported architecture and label any emulation.
