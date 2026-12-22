import { describe, expect, it } from "vitest";

import {
  deploymentDecision,
  requireCurrentRelease,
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
