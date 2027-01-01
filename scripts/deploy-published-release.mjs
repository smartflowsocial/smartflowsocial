import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import {
  liveHealth,
  verifyHostedNavigation,
} from "./check-hosted-deployment.mjs";
import {
  productionVersion,
  releaseVersionError,
} from "./check-release-version.mjs";
import { SHA_RE } from "./release-checks.mjs";
import { requireReleaseChecks } from "./require-release-checks.mjs";

const repository = "smartflowsocial/smartflowsocial";
const appUuid = "gks4ws0oc0ckswosowcs80cg";
const appPath = `/applications/${appUuid}`;
const historyPath = `/deployments${appPath}?take=100`;
const coolify = "https://coolify.smartflow.social";
const production = "https://app.smartflow.social";
const terminal = ["finished", "failed", "cancelled-by-user"];

function requireEvidence(condition, explanation) {
  if (!condition) throw new Error(explanation);
}

function eligibleVersion(release) {
  const version = productionVersion(release.tag_name);
  return release.immutable === true &&
    !release.draft &&
    release.published_at &&
    version &&
    release.prerelease === Number.isFinite(version[3])
    ? version
    : null;
}

export function requireCurrentRelease(release, published) {
  const version = eligibleVersion(release);
  requireEvidence(
    version,
    "Production requires a published immutable stable release or release candidate"
  );
  for (const other of published) {
    const next = eligibleVersion(other);
    if (!next) continue;
    const differentIndex = next.findIndex(
      (part, index) => part !== version[index]
    );
    requireEvidence(
      differentIndex < 0 || next[differentIndex] < version[differentIndex],
      `A newer eligible release exists (${other.tag_name})`
    );
  }
}

export function deploymentDecision(history, candidate, live) {
  const active = history.filter((row) => !terminal.includes(row.status));
  requireEvidence(
    active.length <= 1 && active.every((row) => row.commit === candidate),
    "Another production deployment is active"
  );
  if (active.length) return { action: "wait", id: active[0].id };

  const successful = history.find(
    (row) => row.commit === candidate && row.status === "finished"
  );
  if (live === candidate) return { action: "verify", id: successful?.id };
  requireEvidence(
    !successful,
    "This revision was already deployed and has since been replaced. Use the rollback runbook"
  );
  return { action: "deploy", id: history[0]?.id ?? 0 };
}

function github(path, opts = []) {
  return JSON.parse(
    execFileSync("gh", ["api", ...opts, `repos/${repository}${path}`], {
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
    })
  );
}

function readCurrentRelease(releaseId) {
  const release = github(`/releases/${releaseId}`);
  const published = github("/releases?per_page=100", [
    "--paginate",
    "--slurp",
  ]).flat();
  requireCurrentRelease(release, published);
  return release;
}

export async function resolveRelease(releaseId) {
  const release = readCurrentRelease(releaseId);

  const ref = github(`/git/ref/tags/${release.tag_name}`);
  let object = ref.object;
  for (let depth = 0; object?.type === "tag" && depth < 5; depth += 1) {
    requireEvidence(SHA_RE.test(object.sha), "Invalid annotated release tag");
    object = github(`/git/tags/${object.sha}`).object;
  }
  requireEvidence(
    object?.type === "commit" && SHA_RE.test(object.sha),
    "The release tag must resolve to one commit"
  );
  const candidate = object.sha;
  const main = github("/git/ref/heads/main").object.sha;
  const compare = github(`/compare/${candidate}...${main}`);
  requireEvidence(
    compare.merge_base_commit.sha === candidate,
    "The release commit must be in protected main's history"
  );

  const file = github(`/contents/package.json?ref=${candidate}`);
  const pkg = JSON.parse(
    Buffer.from(file.content, file.encoding).toString("utf8")
  );
  const versionError = releaseVersionError({
    packageVersion: pkg.version,
    tag: release.tag_name,
  });
  requireEvidence(!versionError, versionError);
  await requireReleaseChecks(repository, candidate);
  return { candidate, tag: release.tag_name };
}

async function api(path, body) {
  const response = await fetch(`${coolify}/api/v1${path}`, {
    method: body ? "PATCH" : "GET",
    headers: {
      Authorization: `Bearer ${process.env.COOLIFY_RELEASE_TOKEN}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: body && JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  requireEvidence(
    response.ok,
    `Coolify API returned HTTP ${response.status} for ${path}`
  );
  return response.json();
}

async function history() {
  const { deployments } = await api(historyPath);
  requireEvidence(
    Array.isArray(deployments),
    "Coolify did not return deployment history"
  );
  return deployments;
}

async function verifyDeployment(candidate, decision) {
  for (let attempt = 0; attempt < 110; attempt += 1) {
    const entries = await history();
    const row =
      decision.action === "deploy"
        ? entries.find((item) => item.id > decision.id)
        : entries.find((item) => item.id === decision.id);
    if (row) {
      requireEvidence(
        row.commit === candidate,
        `Unexpected Coolify deployment revision ${row.commit}`
      );
      requireEvidence(
        !["failed", "cancelled-by-user"].includes(row.status),
        `Coolify deployment ${row.deployment_uuid} ended as ${row.status}`
      );
    }
    const waitingOnQueue =
      decision.action !== "verify" && row?.status !== "finished";
    let live;
    if (!waitingOnQueue)
      live = await liveHealth(production).catch(() => undefined);
    if (live === candidate) {
      await sleep(12_000);
      if ((await liveHealth(production)) === candidate) return row;
    }
    await sleep(12_000);
  }
  throw new Error(
    "Coolify did not finish and serve the published commit within the observation window"
  );
}

const fixedSatMigration =
  "prisma/migrations/20270101000000_fixed_hosted_sat_prices/migration.sql";

function hasFixedSatMigration(revision) {
  const { tree, truncated } = github(`/git/trees/${revision}?recursive=1`);
  requireEvidence(
    Array.isArray(tree) && truncated === false,
    "Could not verify the billing migration at the release revision"
  );
  return tree.some(
    ({ path, type }) => path === fixedSatMigration && type === "blob"
  );
}

export function requireDrainedBillingRelease({
  drainedRevision,
  pinnedRevision,
  status,
  runningRevision,
}) {
  requireEvidence(
    SHA_RE.test(drainedRevision ?? "") && drainedRevision === pinnedRevision,
    "Dispatch the first fixed-sat release with the exact drained production revision"
  );
  requireEvidence(
    typeof status === "string" &&
      ["exited", "stopped"].includes(status.split(":")[0]) &&
      !runningRevision,
    "Stop the old application and worker before the fixed-sat migration starts"
  );
}

export async function assertProductionBillingPause(writeRuntimeVariable) {
  const saved = await writeRuntimeVariable({
    key: "HOSTED_BILLING_PAUSED",
    value: "true",
    is_preview: false,
    is_runtime: true,
    is_buildtime: false,
  });
  // Coolify acknowledges the saved variable even when the scoped token cannot read values.
  const visibleValue = saved?.real_value ?? saved?.value;
  requireEvidence(
    saved?.key === "HOSTED_BILLING_PAUSED" &&
      saved.is_preview === false &&
      saved.is_runtime === true &&
      saved.is_buildtime === false &&
      (visibleValue === undefined || visibleValue === "true"),
    "The first fixed-sat app and worker must start with HOSTED_BILLING_PAUSED=true"
  );
}

async function main() {
  requireEvidence(
    process.env.GITHUB_REPOSITORY === repository &&
      process.env.GITHUB_REF === "refs/heads/main",
    "Deployment runs only in the canonical repository on main"
  );
  requireEvidence(
    process.env.PRODUCTION_RELEASES_ENABLED === "true",
    "Production releases are paused"
  );
  requireEvidence(
    process.env.COOLIFY_RELEASE_TOKEN,
    "Missing scoped Coolify release credential"
  );
  const releaseId = process.env.RELEASE_ID;
  requireEvidence(
    /^[1-9]\d*$/.test(releaseId),
    "A published numeric GitHub release ID is required"
  );
  const { candidate, tag } = await resolveRelease(releaseId);
  const [app, entries] = await Promise.all([api(appPath), history()]);
  requireEvidence(
    app.uuid === appUuid &&
      app.git_repository === repository &&
      app.git_branch === "main" &&
      app.settings?.is_auto_deploy_enabled === false &&
      app.settings?.is_preview_deployments_enabled === false &&
      SHA_RE.test(app.git_commit_sha),
    "Production must use canonical main with a pinned commit and push/preview deploys disabled"
  );

  const firstFixedSatRelease =
    hasFixedSatMigration(candidate) &&
    !hasFixedSatMigration(app.git_commit_sha);
  const drainedRevision = process.env.DRAINED_BILLING_REVISION;
  let running;
  if (firstFixedSatRelease) {
    requireEvidence(
      drainedRevision === app.git_commit_sha,
      "Follow the fixed-sat cutover runbook before dispatching this release"
    );
    const runningRevision = await liveHealth(production).catch(() => undefined);
    requireDrainedBillingRelease({
      drainedRevision,
      pinnedRevision: app.git_commit_sha,
      status: app.status,
      runningRevision,
    });
    running = runningRevision;
  } else {
    // A rerun of an explicitly drained release can observe its existing queued deployment.
    const retryingDrainedDeployment =
      SHA_RE.test(drainedRevision ?? "") &&
      app.git_commit_sha === candidate &&
      entries.some(
        (row) => row.commit === candidate && !terminal.includes(row.status)
      );
    running = retryingDrainedDeployment
      ? await liveHealth(production).catch(() => undefined)
      : await liveHealth(production);
  }
  const decision = deploymentDecision(entries, candidate, running);
  if (decision.action === "deploy") {
    const compare = github(`/compare/${app.git_commit_sha}...${candidate}`);
    requireEvidence(
      compare.merge_base_commit.sha === app.git_commit_sha,
      "The release is behind the pinned production revision"
    );
    readCurrentRelease(releaseId);
    if (firstFixedSatRelease) {
      await assertProductionBillingPause((body) =>
        api(`${appPath}/envs`, body)
      );
    }
    // Coolify copies this commit into the queue from the same updated app model.
    // Send it once. A replay checks the queue and live health before writing.
    await api(appPath, { git_commit_sha: candidate, instant_deploy: true });
  }
  const deployment = await verifyDeployment(candidate, decision);
  await verifyHostedNavigation(production);
  const details = deployment?.deployment_uuid
    ? ` (Coolify deployment ${deployment.deployment_uuid})`
    : "";
  const result = `${tag} is healthy on ${candidate}${details}.`;
  console.log(result);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, result + "\n");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
