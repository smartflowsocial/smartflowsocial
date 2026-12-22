/**
 * Decides whether a commit's GitHub checks satisfy a release.
 * A missing, pending, skipped, or failed required check is not a pass.
 * Checks from a different commit are not an input to this function.
 */

export const SHA_RE = /^[0-9a-f]{40}$/;

export const APP_REQUIRED_CHECKS = [
  "Lint, Format & Type Check",
  "Tests & Coverage",
  "Internal Nostr paths",
  "Clean install migrations",
  "Build & Bundle Budget",
  "Docker image boots",
  "E2E Smoke",
  "E2E Core",
  "Gitleaks",
  "Self-host Compose",
  "Production acceptance",
];

/**
 * @param {Array<{ name?: string, status?: string, conclusion?: string | null, completed_at?: string | null }>} runs
 * @param {readonly string[]} requiredNames
 */
export function evaluateRequiredChecks(runs, requiredNames) {
  const byName = new Map();
  for (const run of runs) {
    if (!run?.name) continue;
    const list = byName.get(run.name) ?? [];
    list.push(run);
    byName.set(run.name, list);
  }

  /** @type {Array<{ name: string, result: string }>} */
  const failures = [];
  for (const name of requiredNames) {
    const list = byName.get(name) ?? [];
    if (list.length === 0) {
      failures.push({ name, result: "missing" });
      continue;
    }
    if (list.some((run) => run.status !== "completed")) {
      failures.push({ name, result: "pending" });
      continue;
    }
    const latest = [...list].sort((left, right) => {
      const leftTime = Date.parse(left.completed_at ?? "") || 0;
      const rightTime = Date.parse(right.completed_at ?? "") || 0;
      return rightTime - leftTime;
    })[0];
    if (latest?.conclusion === "skipped") {
      failures.push({ name, result: "skipped" });
      continue;
    }
    if (latest?.conclusion !== "success") {
      failures.push({ name, result: latest?.conclusion || "failed" });
    }
  }
  return failures;
}
