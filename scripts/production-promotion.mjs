import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { SHA_RE } from "./release-checks.mjs";

const repository = "smartflowsocial/smartflowsocial";
const repositoryId = 1459061963;
const policyRef = "refs/heads/release-policy-v4";
const stagePrefix = "ycwockksogkgk00cckgog80k";
const minimumStageAge = 5 * 60_000;
const stagingOrigin = "https://staging.smartflow.social";
const context = "Production promotion / qualified develop";
const imageId = /^sha256:[0-9a-f]{64}$/;
const workflows = {
  "ci.yml": [
    "Lint, Format & Type Check",
    "Tests & Coverage",
    "Internal Nostr paths",
    "Clean install migrations",
    "Build & Bundle Budget",
    "Docker image boots",
  ],
  "e2e.yml": ["E2E Smoke", "E2E Core"],
  "secret-scan.yml": ["Gitleaks"],
  "self-host-compose.yml": ["Self-host Compose"],
};

function requireEvidence(condition, explanation) {
  if (!condition) throw new Error(explanation);
}

export function requireTrustedRun({ attempt, event, ref, repo, pr }) {
  requireEvidence(
    String(attempt) === "1" &&
      event === "workflow_dispatch" &&
      ref === policyRef &&
      repo === repository,
    "Use a fresh dispatch from the protected release policy"
  );
  requireEvidence(
    /^[1-9][0-9]*$/.test(String(pr)),
    "Supply a release PR number"
  );
}

export async function inspectCandidate(get, { pr, candidate }) {
  const [pull, main, develop, mergeRef] = await Promise.all([
    get(`/pulls/${pr}`),
    get("/git/ref/heads/main"),
    get("/git/ref/heads/develop"),
    get(`/git/ref/pull/${pr}/merge`),
  ]);
  const base = main.object.sha;
  const head = pull.head.sha;
  requireEvidence(
    pull.number === Number(pr) &&
      pull.state === "open" &&
      !pull.draft &&
      pull.head.repo?.id === repositoryId &&
      pull.head.repo.full_name === repository &&
      pull.head.ref === "develop" &&
      pull.base.repo?.id === repositoryId &&
      pull.base.repo.full_name === repository &&
      pull.base.ref === "main",
    "Only an open, ready PR from the canonical develop branch to canonical main can promote"
  );
  requireEvidence(
    SHA_RE.test(head) &&
      (candidate === undefined || candidate === head) &&
      head === develop.object.sha &&
      base === pull.base.sha,
    "The selected revision and current PR head or base differ"
  );
  const synthetic = mergeRef.object.sha;
  requireEvidence(
    pull.mergeable === true && pull.merge_commit_sha === synthetic,
    "GitHub has no current mergeable test commit for this PR"
  );
  const [comparison, headCommit, mergeCommit] = await Promise.all([
    get(`/compare/${base}...${head}`),
    get(`/git/commits/${head}`),
    get(`/git/commits/${synthetic}`),
  ]);
  requireEvidence(
    comparison.status === "ahead" && comparison.merge_base_commit.sha === base,
    "The current main commit must already be an ancestor of develop"
  );
  const parents = mergeCommit.parents.map(({ sha }) => sha);
  requireEvidence(
    parents.length === 2 &&
      parents[0] === base &&
      parents[1] === head &&
      mergeCommit.tree.sha === headCommit.tree.sha,
    "The test merge must have the current main/develop parents and the qualified develop tree"
  );
  requireEvidence(pull.node_id, "GitHub did not return the release PR node ID");
  return {
    base,
    candidate: head,
    synthetic,
    tree: headCommit.tree.sha,
    nodeId: pull.node_id,
  };
}

export async function requireSuccessfulPushJobs(get, candidate) {
  await Promise.all(
    Object.entries(workflows).map(async ([file, names]) => {
      const path = `/actions/workflows/${file}/runs?event=push&branch=develop&head_sha=${candidate}&per_page=5`;
      const { workflow_runs: runs } = await get(path);
      const run = runs[0];
      requireEvidence(
        run?.event === "push" &&
          run.head_sha === candidate &&
          run.head_branch === "develop" &&
          run.path === `.github/workflows/${file}` &&
          run.head_repository?.id === repositoryId &&
          run.repository?.id === repositoryId &&
          run.status === "completed" &&
          run.conclusion === "success",
        `No successful current develop push run for ${file} on the selected SHA`
      );
      const { jobs } = await get(
        `/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`
      );
      for (const name of names) {
        const matching = jobs.filter((job) => job.name === name);
        requireEvidence(
          matching.length === 1 &&
            matching[0].status === "completed" &&
            matching[0].conclusion === "success",
          `Required staging candidate job did not succeed: ${name}`
        );
      }
    })
  );
}

export async function requireTrustedCI(get, candidate, policySha) {
  requireEvidence(SHA_RE.test(policySha), "Missing protected policy SHA");
  await Promise.all(
    Object.keys(workflows).map(async (file) => {
      const path = `/contents/.github/workflows/${file}?ref=`;
      const [trusted, live] = await Promise.all([
        get(path + policySha),
        get(path + candidate),
      ]);
      requireEvidence(
        trusted.type === "file" &&
          live.type === "file" &&
          trusted.sha === live.sha,
        `Required workflow ${file} changed. Update the protected release policy before promotion`
      );
    })
  );
}

export function inspectStaging(evidence, candidate, now = Date.now()) {
  for (const [environment, branch] of [
    ["staging", "develop"],
    ["production", "main"],
  ]) {
    const app = evidence[environment];
    requireEvidence(
      app?.source === repository &&
        app.branch === branch &&
        app.selector === "HEAD" &&
        app.autoDeploy === true &&
        app.previews === false &&
        app.active === 0 &&
        app.health === "running:healthy",
      `Coolify ${environment} source, health, deployment switch, or queue is not ready`
    );
  }
  const { staging, runtime } = evidence;
  requireEvidence(
    staging.status === "finished" &&
      staging.revision === candidate &&
      /^[a-z0-9]+$/.test(staging.deployment) &&
      runtime?.tag === `${stagePrefix}:${candidate}` &&
      imageId.test(runtime.image) &&
      /^[0-9a-f]{64}$/.test(runtime.containerId) &&
      runtime.health === "healthy" &&
      runtime.oom === false &&
      runtime.restarts === 0 &&
      runtime.web === 1 &&
      runtime.worker === 1 &&
      runtime.errors === 0 &&
      now - Date.parse(runtime.startedAt) >= minimumStageAge,
    "Staging needs the exact successful deployment and five healthy minutes on the same image"
  );
  return {
    deployment: staging.deployment,
    container: runtime.containerId,
    image: runtime.image,
    startedAt: runtime.startedAt,
  };
}

function observeHost() {
  const {
    STAGING_OBSERVER_HOST,
    STAGING_OBSERVER_HOST_KEY,
    STAGING_OBSERVER_KEY,
  } = process.env;
  requireEvidence(
    /^[a-z0-9][a-z0-9.-]+$/.test(STAGING_OBSERVER_HOST ?? "") &&
      STAGING_OBSERVER_HOST_KEY &&
      STAGING_OBSERVER_KEY,
    "The protected staging observer is not configured"
  );
  const directory = mkdtempSync(join(tmpdir(), "staging-observer-"));
  try {
    const key = join(directory, "identity");
    const hosts = join(directory, "known_hosts");
    writeFileSync(key, STAGING_OBSERVER_KEY.trim() + "\n", { mode: 0o600 });
    writeFileSync(hosts, STAGING_OBSERVER_HOST_KEY.trim() + "\n", {
      mode: 0o600,
    });
    const output = execFileSync(
      "ssh",
      [
        "-oBatchMode=yes",
        "-oConnectTimeout=10",
        "-oIdentitiesOnly=yes",
        "-oIdentityAgent=none",
        "-oStrictHostKeyChecking=yes",
        `-oUserKnownHostsFile=${hosts}`,
        "-oGlobalKnownHostsFile=/dev/null",
        "-i",
        key,
        `sfs-release-observer@${STAGING_OBSERVER_HOST}`,
      ],
      { encoding: "utf8", timeout: 25_000, stdio: ["ignore", "pipe", "ignore"] }
    );
    return JSON.parse(output);
  } catch {
    throw new Error(
      "The pinned, read-only deployment observer did not return valid evidence"
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function requireSameQualification(expected, current) {
  for (const field of [
    "base",
    "candidate",
    "synthetic",
    "tree",
    "nodeId",
    "deployment",
    "container",
    "image",
    "startedAt",
  ]) {
    requireEvidence(
      expected[field] === current[field],
      `Qualification became stale: ${field} changed`
    );
  }
}

export async function requireLiveStaging(candidate, request = fetch) {
  const options = {
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: { "Cache-Control": "no-cache, no-store", Pragma: "no-cache" },
  };
  const health = await request(
    `${stagingOrigin}/healthcheck?promotion=${Date.now()}`,
    {
      ...options,
      headers: { ...options.headers, Accept: "application/json" },
    }
  );
  requireEvidence(
    health.ok,
    "Staging did not return healthy application evidence"
  );
  const body = await health.json();
  requireEvidence(
    body.status === "ok" &&
      body.sourceCommit === candidate &&
      body.sourceCommitStatus === "build" &&
      body.deploymentMode === "hosted" &&
      body.publisherBackend === "internal" &&
      body.nostrReadBackend === "internal",
    "The running staging build differs from the qualified healthy hosted candidate"
  );

  const [signin, dashboard, plans] = await Promise.all([
    request(`${stagingOrigin}/`, options),
    request(`${stagingOrigin}/dashboard`, options),
    request(`${stagingOrigin}/plans`, options),
  ]);
  const html = await signin.text();
  const scriptPolicy =
    (signin.headers.get("content-security-policy") ?? "")
      .split(";")
      .find((policy) => policy.trim().startsWith("script-src ")) ?? "";
  const nonces = [...html.matchAll(/<script\b[^>]*\bnonce="([^"]+)"/gi)];
  const redirect = dashboard.headers.get("location") ?? "";
  requireEvidence(
    signin.ok &&
      plans.ok &&
      !scriptPolicy.includes("'unsafe-inline'") &&
      nonces.length > 0 &&
      nonces.every(([, nonce]) => scriptPolicy.includes(`'nonce-${nonce}'`)) &&
      [302, 303, 307].includes(dashboard.status) &&
      new URL(redirect, stagingOrigin).origin === stagingOrigin &&
      new URL(redirect, stagingOrigin).pathname === "/login",
    "Staging did not pass the nonce CSP, plans, and signed-out navigation smoke"
  );
}

export async function github(path, token, body, method = "POST") {
  requireEvidence(token, "A GitHub token is required");
  const url =
    path === "/graphql"
      ? "https://api.github.com/graphql"
      : `https://api.github.com/repos/${repository}${path}`;
  const response = await fetch(url, {
    method: body === undefined ? "GET" : method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail =
      typeof body?.message === "string"
        ? `: ${body.message.slice(0, 400)}`
        : "";
    const error = new Error(
      `GitHub rejected ${path} (HTTP ${response.status})${detail}`
    );
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? undefined : response.json();
}

export async function mergeExactPullRequest({ pr, nodeId, candidate, token }) {
  try {
    const result = await github(
      `/pulls/${pr}/merge`,
      token,
      { sha: candidate, merge_method: "merge" },
      "PUT"
    );
    requireEvidence(result.merged, "GitHub declined the checked merge");
    return { sha: result.sha, api: "REST" };
  } catch (error) {
    if (error.status !== 405) throw error;
    console.log(
      "The REST merge was rejected. Trying GitHub's GraphQL merge operation with the same expected head."
    );
    const result = await github("/graphql", token, {
      query: `mutation MergeExactPullRequest($input: MergePullRequestInput!) {
        mergePullRequest(input: $input) {
          pullRequest { id merged mergeCommit { oid } }
        }
      }`,
      variables: {
        input: {
          pullRequestId: nodeId,
          expectedHeadOid: candidate,
          mergeMethod: "MERGE",
        },
      },
    });
    const pull = result.data?.mergePullRequest?.pullRequest;
    const issue = result.errors?.[0]?.message;
    requireEvidence(
      !issue &&
        pull?.id === nodeId &&
        pull.merged &&
        SHA_RE.test(pull.mergeCommit?.oid ?? ""),
      `GitHub declined the checked GraphQL merge${issue ? `: ${issue.slice(0, 400)}` : ""}`
    );
    return { sha: pull.mergeCommit.oid, api: "GraphQL" };
  }
}

async function main() {
  const pr = process.env.RELEASE_PR ?? "";
  requireTrustedRun({
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    event: process.env.GITHUB_EVENT_NAME,
    ref: process.env.GITHUB_REF,
    repo: process.env.GITHUB_REPOSITORY,
    pr,
  });
  const get = (path) => github(path, process.env.GH_TOKEN);

  async function qualification(candidate) {
    const inspected = await inspectCandidate(get, { pr, candidate });
    await requireLiveStaging(inspected.candidate);
    const staging = inspectStaging(observeHost(), inspected.candidate);
    return { ...inspected, ...staging };
  }

  if (process.argv.includes("--prepare")) {
    const selected = await qualification();
    await Promise.all([
      requireTrustedCI(get, selected.candidate, process.env.GITHUB_SHA),
      requireSuccessfulPushJobs(get, selected.candidate),
    ]);
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `candidate=${selected.candidate}\nqualification=${JSON.stringify(selected)}\n`
    );
    console.log(
      `Qualified PR #${pr} for isolated testing at ${selected.candidate} on ${selected.image}`
    );
    return;
  }
  requireEvidence(
    process.argv.includes("--promote"),
    "Select a promotion mode"
  );
  const selected = JSON.parse(process.env.RELEASE_QUALIFICATION ?? "null");
  requireEvidence(
    SHA_RE.test(selected?.candidate ?? ""),
    "Missing qualification from this run"
  );
  await requireSuccessfulPushJobs(get, selected.candidate);
  requireSameQualification(selected, await qualification(selected.candidate));
  const record =
    `PR #${pr}\n\nDevelop: ${selected.candidate}\n\nMain: ${selected.base}\n\n` +
    `Tree: ${selected.tree}\n\nCoolify staging deployment: ${selected.deployment}\n\n` +
    `Observed Docker image ID: ${selected.image}`;
  const token = process.env.RELEASE_APP_TOKEN;
  const checks = [];
  const externalId = `${pr}/${selected.base}/${selected.candidate}/${selected.image}`;
  try {
    // GitHub evaluates required checks on either the PR head or its test merge.
    for (const sha of [selected.candidate, selected.synthetic]) {
      const check = await github("/check-runs", token, {
        name: context,
        head_sha: sha,
        status: "completed",
        conclusion: "success",
        external_id: externalId,
        details_url: `https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`,
        output: {
          title: "Exact staging revision qualified",
          summary: record,
        },
      });
      checks.push(check);
      requireEvidence(
        check.head_sha === sha && check.app?.id === 6333224,
        "GitHub did not record the promotion check from the expected App and revision"
      );
    }
    requireSameQualification(selected, await qualification(selected.candidate));
    const current = await inspectCandidate(get, {
      pr,
      candidate: selected.candidate,
    });
    requireSameQualification(selected, { ...selected, ...current });
    const result = await mergeExactPullRequest({
      pr,
      nodeId: selected.nodeId,
      candidate: selected.candidate,
      token,
    });
    requireEvidence(
      SHA_RE.test(result.sha),
      "GitHub did not return the production merge SHA"
    );
    const merged = await get(`/git/commits/${result.sha}`);
    requireEvidence(
      merged.tree.sha === selected.tree &&
        merged.parents.length === 2 &&
        merged.parents[0].sha === selected.base &&
        merged.parents[1].sha === selected.candidate,
      "Incident: the production merge differs from the qualified tree or parents"
    );
    console.log(
      `Merged qualified PR #${pr} as ${result.sha} via ${result.api}\n${record}`
    );
  } catch (error) {
    const revocations = await Promise.allSettled(
      checks.map((check) =>
        github(
          `/check-runs/${check.id}`,
          token,
          {
            conclusion: "failure",
            output: { title: "Promotion aborted", summary: record },
          },
          "PATCH"
        )
      )
    );
    if (revocations.some(({ status }) => status === "rejected")) {
      console.error("At least one promotion check could not be revoked");
    }
    throw error;
  }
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
