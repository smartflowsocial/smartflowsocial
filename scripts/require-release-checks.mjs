/** Read GitHub Actions checks for the exact release commit. */

import {
  APP_REQUIRED_CHECKS,
  evaluateRequiredChecks,
} from "./release-checks.mjs";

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
        "User-Agent": "smartflowsocial-release-deployment",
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
