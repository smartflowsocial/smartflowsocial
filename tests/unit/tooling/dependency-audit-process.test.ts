import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { describe, expect, it } from "vitest";

function runAudit(output: unknown, status: number) {
  const bin = mkdtempSync(join(tmpdir(), "sfs-dependency-audit-"));
  try {
    writeFileSync(
      join(bin, "pnpm"),
      `#!/bin/bash\ncat <<'EOF'\n${JSON.stringify(output)}\nEOF\nexit ${status}\n`,
      { mode: 0o755 }
    );
    return spawnSync(process.execPath, ["scripts/audit-dependency-graph.mjs"], {
      env: { ...process.env, PATH: [bin, process.env["PATH"]].join(delimiter) },
      encoding: "utf8",
      timeout: 5000,
    });
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
}

function advisoryReport(severity: "moderate" | "high") {
  return {
    advisories: {
      fixture: {
        severity,
        module_name: "fixture-tool",
        github_advisory_id: "fixture",
        findings: [{ dev: true }],
      },
    },
    metadata: {
      vulnerabilities: {
        moderate: Number(severity === "moderate"),
        high: Number(severity === "high"),
        critical: 0,
      },
    },
  };
}

describe("full dependency audit", () => {
  it("keeps moderate build advisories in the report", () => {
    const report = advisoryReport("moderate");
    const result = runAudit(report, 1);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual(report);
  });

  it("reports and fails on a high build advisory", () => {
    const result = runAudit(advisoryReport("high"), 1);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("fixture-tool");
  });

  it("rejects an error document even if the command exits successfully", () => {
    const result = runAudit({ error: "fixture registry error" }, 0);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("did not return an advisory report");
  });
});
