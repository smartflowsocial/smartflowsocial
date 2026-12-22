/**
 * Fails unless the named commits already have successful required checks.
 * Does not create a GitHub Release and does not deploy.
 *
 *   CANDIDATE_SHA=... PUBLISHER_SHA=... \
 *     node scripts/require-release-checks.mjs --expect-head
 */

import { execFileSync } from "node:child_process";

import {
  APP_REQUIRED_CHECKS,
  evaluateRequiredChecks,
  releaseInputErrors,
} from "./release-checks.mjs";

const APP_REPOSITORY =
  process.env.APP_REPOSITORY ?? "smartflowsocial/smartflowsocial";

function headSha() {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
}

async function checkRuns(repository, sha) {
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? "";
  if (!token) {
    throw new Error("GITHUB_TOKEN is required to read check runs");
  }
  /** @type {Array<{ name?: string, status?: string, conclusion?: string | null, completed_at?: string | null, head_sha?: string, app?: { id?: number } }>} */
  const runs = [];
  for (let page = 1; page <= 10; page += 1) {
    const url = `https://api.github.com/repos/${repository}/commits/${sha}/check-runs?per_page=100&page=${page}`;
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "smartflowsocial-release-validation",
      },
    });
    if (!response.ok) {
      throw new Error(
        `could not read checks for ${repository}@${sha} (HTTP ${response.status})`
      );
    }
    const body = await response.json();
    const pageRuns = Array.isArray(body.check_runs) ? body.check_runs : [];
    runs.push(...pageRuns);
    if (pageRuns.length < 100) break;
  }
  return runs;
}

export async function requireReleaseChecks(repository, candidate) {
  const runs = await checkRuns(repository, candidate);
  const failures = evaluateRequiredChecks(
    runs.filter((run) => run.app?.id === 15368 && run.head_sha === candidate),
    APP_REQUIRED_CHECKS
  );
  if (failures.length) {
    throw new Error(
      failures.map(({ name, result }) => `${name} is ${result}`).join("\n")
    );
  }
  console.log(`${repository}@${candidate}: required checks passed`);
}

async function main() {
  const inputErrors = releaseInputErrors({
    candidateSha: process.env.CANDIDATE_SHA,
    publisherSha: process.env.PUBLISHER_SHA,
    publisherMode: process.env.PUBLISHER_MODE,
    headSha: process.argv.includes("--expect-head") ? headSha() : undefined,
    expectHead: process.argv.includes("--expect-head"),
  });
  if (inputErrors.length > 0) {
    for (const error of inputErrors) console.error(error);
    process.exit(1);
  }

  const candidate = process.env.CANDIDATE_SHA;
  await requireReleaseChecks(APP_REPOSITORY, candidate);
  console.log(
    "internal publisher: this release does not check an external HTTP publisher"
  );
  console.log(
    "release checks passed for this candidate. No release was published and nothing was deployed."
  );
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  process.argv[1].endsWith("require-release-checks.mjs");

if (invokedDirectly) {
  main().catch((error) => {
    console.error(
      error instanceof Error ? error.message : "release check failed"
    );
    process.exit(1);
  });
}
