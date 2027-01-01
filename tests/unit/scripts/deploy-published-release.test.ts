import { describe, expect, it } from "vitest";

import {
  assertProductionBillingPause,
  deploymentDecision,
  requireCurrentRelease,
  requireDrainedBillingRelease,
} from "../../../scripts/deploy-published-release.mjs";

const rc = {
  draft: false,
  immutable: true,
  published_at: "2026-12-22T00:00:00Z",
  prerelease: true,
  tag_name: "v1.0.0-rc.2",
};

describe("published deployment eligibility", () => {
  it("accepts a matching immutable release candidate and ignores historical releases", () => {
    expect(() =>
      requireCurrentRelease(rc, [
        { ...rc, tag_name: "v1.0.0-rc.1" },
        { ...rc, tag_name: "v1.0.0", immutable: false },
      ])
    ).not.toThrow();
  });

  it("rejects older releases and sorts release candidates numerically", () => {
    expect(() =>
      requireCurrentRelease(rc, [{ ...rc, tag_name: "v1.0.0-rc.10" }])
    ).toThrow(/newer eligible release/);
    expect(() =>
      requireCurrentRelease(rc, [
        { ...rc, tag_name: "v1.0.0", prerelease: false },
      ])
    ).toThrow(/newer eligible release/);
  });

  it.each([
    { immutable: false },
    { draft: true },
    { published_at: null },
    { prerelease: false },
    { tag_name: "v1.0.0-beta.2" },
  ])("rejects an ineligible release (%j)", (changed) => {
    expect(() => requireCurrentRelease({ ...rc, ...changed }, [])).toThrow(
      /published immutable/
    );
  });
});

describe("deployment replay and rollback protection", () => {
  it("waits for the same queued candidate", () => {
    const row = { id: 2, commit: "new", status: "queued" };
    expect(deploymentDecision([row], "new", "old")).toEqual({
      action: "wait",
      id: 2,
    });
    expect(() => deploymentDecision([row], "different", "old")).toThrow(
      /Another production deployment/
    );
  });

  it("verifies the live revision without a duplicate deployment", () => {
    const row = { id: 2, commit: "new", status: "finished" };
    expect(deploymentDecision([row], "new", "new")).toEqual({
      action: "verify",
      id: 2,
    });
    expect(() => deploymentDecision([row], "new", "old")).toThrow(
      /already deployed/
    );
  });
});

describe("first fixed-sat release drain", () => {
  const prior = "a".repeat(40);
  const drained = {
    drainedRevision: prior,
    pinnedRevision: prior,
    status: "exited:unhealthy",
    runningRevision: undefined,
  };

  it("accepts the exact stopped revision", () => {
    expect(() => requireDrainedBillingRelease(drained)).not.toThrow();
  });

  it("fails closed if the dispatch names a different or missing revision", () => {
    for (const drainedRevision of [undefined, "b".repeat(40)]) {
      expect(() =>
        requireDrainedBillingRelease({ ...drained, drainedRevision })
      ).toThrow(/exact drained production revision/);
    }
  });

  it("fails closed if Coolify is running or the old app still serves traffic", () => {
    for (const override of [
      { status: "running:unhealthy" },
      { runningRevision: prior },
    ]) {
      expect(() =>
        requireDrainedBillingRelease({ ...drained, ...override })
      ).toThrow(/Stop the old application/);
    }
  });
});

describe("first fixed-sat release billing pause", () => {
  const saved = {
    key: "HOSTED_BILLING_PAUSED",
    is_preview: false,
    is_runtime: true,
    is_buildtime: false,
  };

  it("writes the pause and accepts a Coolify response that hides values", async () => {
    await assertProductionBillingPause(async (body: unknown) => {
      expect(body).toEqual({ ...saved, value: "true" });
      return saved;
    });
  });

  it("rejects an incorrect response from Coolify", async () => {
    for (const override of [
      { value: "false" },
      { is_runtime: false },
      { is_preview: true },
      { is_buildtime: true },
      { key: undefined },
    ]) {
      await expect(
        assertProductionBillingPause(async () => ({ ...saved, ...override }))
      ).rejects.toThrow(/HOSTED_BILLING_PAUSED=true/);
    }
  });
});
