import { pathToFileURL } from "node:url";

import { OWNER_APPROVAL_PHRASE, SHA_RE } from "./release-checks.mjs";

const repository = "smartflowsocial/smartflowsocial";
const repositoryId = 1459061963;
const ownerId = "34356024";
const policyRef = "refs/heads/release-policy-v3";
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

export function requireOwnerAcceptance({
  actorId,
  attempt,
  ref,
  approval,
  candidate,
  pr,
  image,
}) {
  requireEvidence(
    String(actorId) === ownerId &&
      String(attempt) === "1" &&
      ref === policyRef &&
      approval === OWNER_APPROVAL_PHRASE,
    "Promotion requires a fresh dispatch by the owner from the protected policy branch"
  );
  requireEvidence(
    SHA_RE.test(candidate) &&
      /^[1-9][0-9]*$/.test(String(pr)) &&
      imageId.test(image),
    "Acceptance must identify the PR, full develop SHA, and staging Docker image ID"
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
    candidate === pull.head.sha &&
      candidate === develop.object.sha &&
      base === pull.base.sha,
    "The accepted SHA and current PR head or base differ"
  );
  const synthetic = mergeRef.object.sha;
  requireEvidence(
    pull.mergeable === true && pull.merge_commit_sha === synthetic,
    "GitHub has no current mergeable test commit for this PR"
  );
  const [comparison, headCommit, mergeCommit] = await Promise.all([
    get(`/compare/${base}...${candidate}`),
    get(`/git/commits/${candidate}`),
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
      parents[1] === candidate &&
      mergeCommit.tree.sha === headCommit.tree.sha,
    "The test merge must have the current main/develop parents and the qualified develop tree"
  );
  requireEvidence(pull.node_id, "GitHub did not return the release PR node ID");
  return { base, synthetic, tree: headCommit.tree.sha, nodeId: pull.node_id };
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
        `No successful current develop push run for ${file} on the accepted SHA`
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
    "The running staging build differs from the accepted healthy hosted candidate"
  );

  const [signin, dashboard] = await Promise.all([
    request(`${stagingOrigin}/`, options),
    request(`${stagingOrigin}/dashboard`, options),
  ]);
  const csp = signin.headers.get("content-security-policy") ?? "";
  const redirect = dashboard.headers.get("location") ?? "";
  requireEvidence(
    signin.ok &&
      /'nonce-[A-Za-z0-9+/_=-]+'/.test(csp) &&
      [302, 303, 307].includes(dashboard.status) &&
      new URL(redirect, stagingOrigin).origin === stagingOrigin &&
      new URL(redirect, stagingOrigin).pathname === "/login",
    "Staging did not pass the nonce CSP and signed-out navigation smoke"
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
  const input = {
    actorId: process.env.GITHUB_ACTOR_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    ref: process.env.GITHUB_REF,
    approval: process.env.RELEASE_OWNER_APPROVAL,
    candidate: process.env.RELEASE_CANDIDATE_SHA ?? "",
    pr: process.env.RELEASE_PR ?? "",
    image: process.env.STAGING_IMAGE_ID ?? "",
  };
  requireOwnerAcceptance(input);
  const get = (path) => github(path, process.env.GH_TOKEN);
  const accepted = await inspectCandidate(get, input);
  await requireSuccessfulPushJobs(get, input.candidate);
  await requireLiveStaging(input.candidate);

  if (process.argv.includes("--verify-only")) {
    console.log(
      `Verified PR #${input.pr}, develop ${input.candidate}, tree ${accepted.tree}`
    );
    return;
  }
  requireEvidence(
    process.argv.includes("--promote"),
    "Select a promotion mode"
  );

  const current = await inspectCandidate(get, input);
  requireEvidence(
    current.synthetic === accepted.synthetic,
    "The tested PR merge commit changed during qualification"
  );
  const record =
    `PR #${input.pr}\n\nDevelop: ${input.candidate}\n\nMain: ${accepted.base}\n\n` +
    `Tree: ${accepted.tree}\n\nStaging Docker image ID attested by owner: ${input.image}`;
  const token = process.env.RELEASE_APP_TOKEN;
  const checks = [];
  const externalId = `${input.pr}/${accepted.base}/${input.candidate}/${input.image}`;
  try {
    // GitHub evaluates required checks on either the PR head or its test merge.
    for (const sha of [input.candidate, accepted.synthetic]) {
      const check = await github("/check-runs", token, {
        name: context,
        head_sha: sha,
        status: "completed",
        conclusion: "success",
        external_id: externalId,
        details_url: `https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`,
        output: {
          title: "Owner accepted the qualified staging revision",
          summary: record,
        },
      });
      checks.push(check);
      requireEvidence(
        check.head_sha === sha &&
          check.app?.slug === "smartflowsocial-release-gate",
        "GitHub did not record the promotion check from the expected App and revision"
      );
    }
    await requireLiveStaging(input.candidate);
    const latest = await inspectCandidate(get, input);
    requireEvidence(
      latest.synthetic === accepted.synthetic,
      "The tested PR merge commit changed before merge"
    );
    const result = await mergeExactPullRequest({
      pr: input.pr,
      nodeId: latest.nodeId,
      candidate: input.candidate,
      token,
    });
    console.log(
      `Merged qualified PR #${input.pr} as ${result.sha} via ${result.api}`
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
