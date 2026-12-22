import assert from "node:assert/strict";
import { test } from "node:test";

import {
  inspectCandidate,
  requireLiveStaging,
  inspectStaging,
  requireSameQualification,
  requireTrustedCI,
  requireTrustedRun,
  requireSuccessfulPushJobs,
} from "./production-promotion.mjs";

const base = "a".repeat(40);
const candidate = "b".repeat(40);
const synthetic = "c".repeat(40);
const tree = "d".repeat(40);
const repository = {
  id: 1459061963,
  full_name: "smartflowsocial/smartflowsocial",
};
const input = {
  pr: "18",
  candidate,
  attempt: "1",
  ref: "refs/heads/release-policy-v4",
  repo: repository.full_name,
  event: "workflow_dispatch",
};

function fixture() {
  const pull = {
    node_id: "pull-request-fixture",
    number: 18,
    state: "open",
    draft: false,
    mergeable: true,
    merge_commit_sha: synthetic,
    head: { repo: repository, ref: "develop", sha: candidate },
    base: { repo: repository, ref: "main", sha: base },
  };
  const develop = { object: { sha: candidate } };
  const merge = {
    parents: [{ sha: base }, { sha: candidate }],
    tree: { sha: tree },
  };
  const responses = {
    "/pulls/18": pull,
    "/git/ref/heads/main": { object: { sha: base } },
    "/git/ref/heads/develop": develop,
    "/git/ref/pull/18/merge": { object: { sha: synthetic } },
    [`/compare/${base}...${candidate}`]: {
      status: "ahead",
      merge_base_commit: { sha: base },
    },
    [`/git/commits/${candidate}`]: { tree: { sha: tree } },
    [`/git/commits/${synthetic}`]: merge,
  };
  return {
    pull,
    develop,
    merge,
    get: (path) => {
      assert.ok(Object.hasOwn(responses, path), path);
      return responses[path];
    },
  };
}

test("fresh dispatch accepts authorized callers without a personal identity", () => {
  requireTrustedRun(input);
  for (const invalid of [
    { event: "pull_request" },
    { repo: "fork/smartflowsocial" },
    { attempt: "2" },
    { ref: "refs/heads/develop" },
    { pr: "18;19" },
  ]) {
    assert.throws(() => requireTrustedRun({ ...input, ...invalid }));
  }
});

test("only the current canonical PR and its exact test merge tree qualify", async () => {
  assert.deepEqual(await inspectCandidate(fixture().get, { pr: input.pr }), {
    base,
    candidate,
    synthetic,
    tree,
    nodeId: "pull-request-fixture",
  });
  for (const change of [
    ({ pull }) => {
      pull.head.ref = "feature";
    },
    ({ pull }) => {
      pull.head.repo = { ...repository, id: 2 };
    },
    ({ pull }) => {
      pull.base.ref = "develop";
    },
    ({ pull }) => {
      pull.number = 19;
    },
    ({ pull }) => {
      pull.merge_commit_sha = base;
    },
    ({ pull }) => {
      pull.draft = true;
    },
    ({ develop }) => {
      develop.object.sha = tree;
    },
    ({ merge }) => {
      merge.tree.sha = base;
    },
    ({ merge }) => {
      merge.parents[0].sha = tree;
    },
  ]) {
    const data = fixture();
    change(data);
    await assert.rejects(inspectCandidate(data.get, input));
  }
});

test("live staging smoke must serve the exact revision", async () => {
  function request(sourceCommit) {
    return async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/") {
        return new Response('<script nonce="fixture"></script>', {
          headers: { "content-security-policy": "script-src 'nonce-fixture'" },
        });
      }
      if (parsed.pathname === "/plans") return new Response("plans");
      if (parsed.pathname === "/dashboard") {
        return new Response(null, {
          status: 302,
          headers: { location: "/login" },
        });
      }
      return Response.json({
        status: "ok",
        sourceCommit,
        sourceCommitStatus: "build",
        deploymentMode: "hosted",
        publisherBackend: "internal",
        nostrReadBackend: "internal",
      });
    };
  }
  await requireLiveStaging(candidate, request(candidate));
  await assert.rejects(requireLiveStaging(candidate, request(base)), /differs/);
});

test("neutral, skipped and unrelated workflow runs cannot qualify", async () => {
  const checks = {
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
  const files = Object.keys(checks);
  function api(jobConclusion, head = candidate, event = "push") {
    return async (path) => {
      if (path.includes("/workflows/")) {
        const file = path.split("/")[3];
        return {
          workflow_runs: [
            {
              id: files.indexOf(file) + 1,
              run_attempt: 1,
              event,
              head_sha: head,
              head_branch: "develop",
              path: `.github/workflows/${file}`,
              repository,
              head_repository: repository,
              status: "completed",
              conclusion: "success",
            },
          ],
        };
      }
      const file = files[Number(path.split("/")[3]) - 1];
      return {
        jobs: checks[file].map((name) => ({
          name,
          status: "completed",
          conclusion: jobConclusion,
        })),
      };
    };
  }
  await requireSuccessfulPushJobs(api("success"), candidate);
  for (const conclusion of ["neutral", "skipped", "failure"]) {
    await assert.rejects(requireSuccessfulPushJobs(api(conclusion), candidate));
  }
  await assert.rejects(
    requireSuccessfulPushJobs(api("success", base), candidate)
  );
  await assert.rejects(
    requireSuccessfulPushJobs(
      api("success", candidate, "pull_request"),
      candidate
    )
  );
});

test("candidate workflow files must match the protected engineering policy", async () => {
  const snapshot = { type: "file", sha: tree };
  await requireTrustedCI(async () => snapshot, candidate, base);
  await assert.rejects(
    requireTrustedCI(
      async (path) =>
        path.endsWith(candidate) ? { ...snapshot, sha: synthetic } : snapshot,
      candidate,
      base
    ),
    /changed/
  );
});

test("host evidence fails closed for a stale, replaced, restarting, or queued deployment", () => {
  const now = Date.parse("2026-12-22T09:10:00Z");
  const config = {
    source: repository.full_name,
    branch: "develop",
    selector: "HEAD",
    autoDeploy: true,
    previews: false,
    active: 0,
    health: "running:healthy",
  };
  const host = {
    staging: {
      ...config,
      status: "finished",
      revision: candidate,
      deployment: "test0123",
    },
    production: { ...config, branch: "main" },
    runtime: {
      tag: `ycwockksogkgk00cckgog80k:${candidate}`,
      image: `sha256:${"1".repeat(64)}`,
      containerId: "2".repeat(64),
      health: "healthy",
      oom: false,
      restarts: 0,
      web: 1,
      worker: 1,
      errors: 0,
      startedAt: "2026-12-22T09:04:59Z",
    },
  };
  const expected = inspectStaging(host, candidate, now);
  requireSameQualification(expected, { ...expected });
  const changedImage = structuredClone(host);
  changedImage.runtime.image = `sha256:${"3".repeat(64)}`;
  assert.throws(
    () =>
      requireSameQualification(
        expected,
        inspectStaging(changedImage, candidate, now)
      ),
    /image changed/
  );
  for (const change of [
    (value) => {
      value.staging.revision = base;
    },
    (value) => {
      value.staging.active = 1;
    },
    (value) => {
      value.production.autoDeploy = false;
    },
    (value) => {
      value.runtime.startedAt = "2026-12-22T09:05:01Z";
    },
    (value) => {
      value.runtime.restarts = 1;
    },
    (value) => {
      value.runtime.worker = 0;
    },
    (value) => {
      value.runtime.errors = 1;
    },
  ]) {
    const bad = structuredClone(host);
    change(bad);
    assert.throws(() => inspectStaging(bad, candidate, now));
  }
});
