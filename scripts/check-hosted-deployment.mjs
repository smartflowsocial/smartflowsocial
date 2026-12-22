import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { SHA_RE } from "./release-checks.mjs";

function requireEvidence(condition, explanation) {
  if (!condition) throw new Error(explanation);
}

export async function liveHealth(origin) {
  const response = await fetch(`${origin}/healthcheck?release=${Date.now()}`, {
    headers: { Accept: "application/json", "Cache-Control": "no-store" },
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  requireEvidence(
    response.ok,
    `Hosted health returned HTTP ${response.status}`
  );
  const data = await response.json();
  requireEvidence(
    data.status === "ok" &&
      data.deploymentMode === "hosted" &&
      data.sourceCommitStatus === "build" &&
      data.publisherBackend === "internal" &&
      data.nostrReadBackend === "internal" &&
      SHA_RE.test(data.sourceCommit),
    "Hosted health did not report a healthy hosted build revision"
  );
  return data.sourceCommit;
}

export async function verifyHostedNavigation(origin) {
  const responses = await Promise.all(
    ["/", "/dashboard", "/plans"].map((path) =>
      fetch(origin + path, {
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
      })
    )
  );
  const [signin, dashboard, plans] = responses;
  const scripts =
    signin.headers
      .get("content-security-policy")
      ?.split(";")
      .find((policy) => policy.trim().startsWith("script-src ")) ?? "";
  const login = new URL(dashboard.headers.get("location") ?? "/", origin);
  requireEvidence(
    signin.ok &&
      plans.ok &&
      /'nonce-[A-Za-z0-9+/_=-]+'/.test(scripts) &&
      !scripts.includes("'unsafe-inline'") &&
      [302, 303, 307].includes(dashboard.status) &&
      login.origin === origin &&
      login.pathname === "/login",
    "Hosted sign-in, plans, or protected navigation smoke failed"
  );
}

async function checkStaging() {
  const origin = "https://staging.smartflow.social";
  const revision = process.env.GITHUB_SHA;
  requireEvidence(SHA_RE.test(revision), "Expected a full staging revision");
  for (let attempt = 0; attempt < 48; attempt += 1) {
    if ((await liveHealth(origin).catch(() => undefined)) === revision) {
      await verifyHostedNavigation(origin);
      requireEvidence(
        (await liveHealth(origin)) === revision,
        "Staging changed during the live smoke test"
      );
      console.log(
        `Staging serves ${revision} with healthy signed-out navigation`
      );
      return;
    }
    await sleep(12_000);
  }
  throw new Error(`Staging did not report the deployed revision ${revision}`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  checkStaging().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
