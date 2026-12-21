import assert from "node:assert/strict";
import { test } from "node:test";

import {
  inspectCandidate,
  requireLiveStaging,
  requireOwnerAcceptance,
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
  actorId: "34356024",
  attempt: "1",
  ref: "refs/heads/release-policy-v3",
  approval: "approve-release",
  image: `sha256:${"f".repeat(64)}`,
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

test("owner acceptance binds the PR, candidate and image to a fresh trusted dispatch", () => {
  requireOwnerAcceptance(input);
  for (const invalid of [
    { approval: "" },
    { actorId: "1" },
    { attempt: "2" },
    { ref: "refs/heads/develop" },
    { image: "latest" },
  ]) {
    assert.throws(() => requireOwnerAcceptance({ ...input, ...invalid }));
  }
});

test("only the current canonical PR and its exact test merge tree qualify", async () => {
  assert.deepEqual(await inspectCandidate(fixture().get, input), {
    base,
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

test("approval requires live staging on the accepted revision", async () => {
  function request(sourceCommit) {
    return async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/") {
        return new Response("signin", {
          headers: { "content-security-policy": "script-src 'nonce-fixture'" },
        });
      }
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
