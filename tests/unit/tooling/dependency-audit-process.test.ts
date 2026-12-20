import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { describe, expect, it } from "vitest";

function runAudit(output: unknown, status: number, when?: string) {
  const bin = mkdtempSync(join(tmpdir(), "sfs-dependency-audit-"));
  try {
    writeFileSync(
      join(bin, "pnpm"),
      `#!/bin/bash\ncat <<'EOF'\n${JSON.stringify(output)}\nEOF\nexit ${status}\n`,
      { mode: 0o755 }
    );
    const command = ["scripts/audit-dependency-graph.mjs"];
    if (when) {
      const clock = `const Original = Date; globalThis.Date = class extends Original { constructor(...args) { if (args.length === 0) super("${when}"); else super(...args); } };`;
      command.unshift(
        "--import",
        `data:text/javascript,${encodeURIComponent(clock)}`
      );
    }
    return spawnSync(process.execPath, command, {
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
        github_advisory_id: "GHSA-fixture",
        vulnerable_versions: "<2.0.0",
        patched_versions: ">=2.0.0",
        findings: [{ dev: true, version: "1.0.0", paths: [".>fixture-tool"] }],
      },
    },
    metadata: {
      vulnerabilities: {
        info: 0,
        low: 0,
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
    expect(JSON.parse(result.stdout)).toMatchObject({
      audit: report,
      findings: [{ status: "needs-review" }],
    });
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
  it("fails when an exact accepted path reaches its review deadline", () => {
    const report = advisoryReport("moderate");
    const finding = report.advisories.fixture;
    finding.github_advisory_id = "GHSA-g3hv-75wg-m249";
    finding.module_name = "minimatch";
    finding.findings = [
      {
        dev: true,
        version: "10.2.6",
        paths: [".>@react-router/fs-routes>minimatch"],
      },
    ];
    expect(runAudit(report, 1, "2027-01-19T23:59:59Z").status).toBe(0);
    const expired = runAudit(report, 1, "2027-01-20T00:00:00Z");
    expect(expired.status).toBe(1);
    expect(JSON.parse(expired.stdout)).toMatchObject({
      findings: [{ status: "expired" }],
    });
  });

  it("fails when reported severity and registry totals disagree", () => {
    const report = advisoryReport("high");
    report.metadata.vulnerabilities.high = 0;
    expect(runAudit(report, 0).status).toBe(1);
  });
});
