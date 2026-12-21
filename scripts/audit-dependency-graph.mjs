import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const production = process.argv.includes("--production");
const audit = spawnSync(
  "pnpm",
  ["audit", "--json", ...(production ? ["--prod"] : [])],
  {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  }
);
if (audit.error || audit.signal || ![0, 1].includes(audit.status)) {
  throw new Error("pnpm audit did not complete", {
    cause: audit.error ?? audit.stderr,
  });
}
const report = JSON.parse(audit.stdout);
const totals = report.metadata?.vulnerabilities;
const severities = ["info", "low", "moderate", "high", "critical"];
const isRecord = (value) =>
  value && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim().length > 0;
const isPathList = (value) =>
  Array.isArray(value) && value.length > 0 && value.every(isText);
if (
  !isRecord(report.advisories) ||
  !isRecord(totals) ||
  !severities.every(
    (level) => Number.isInteger(totals[level]) && totals[level] >= 0
  )
) {
  throw new Error("pnpm audit did not return an advisory report");
}

const advisories = Object.values(report.advisories);
const counts = Object.fromEntries(severities.map((level) => [level, 0]));
for (const advisory of advisories) {
  if (
    !isRecord(advisory) ||
    !severities.includes(advisory.severity) ||
    !isText(advisory.github_advisory_id) ||
    !isText(advisory.module_name) ||
    !isText(advisory.vulnerable_versions) ||
    !isText(advisory.patched_versions) ||
    !Array.isArray(advisory.findings) ||
    !advisory.findings.length ||
    !advisory.findings.every(
      (finding) =>
        isRecord(finding) &&
        isText(finding.version) &&
        typeof finding.dev === "boolean" &&
        isPathList(finding.paths)
    )
  ) {
    throw new Error("pnpm audit returned a malformed advisory");
  }
  counts[advisory.severity]++;
}
if (
  (audit.status === 1 && advisories.length === 0) ||
  !severities.every((level) => counts[level] === totals[level])
) {
  throw new Error("pnpm audit returned inconsistent advisory totals");
}

const policy = JSON.parse(
  readFileSync(
    new URL(
      "../security/dependency-advisory-dispositions.json",
      import.meta.url
    ),
    "utf8"
  )
);
if (
  !Array.isArray(policy) ||
  !policy.every((entry) => {
    if (
      !isRecord(entry) ||
      !["info", "low", "moderate"].includes(entry.severity) ||
      !["production", "build", "development"].includes(entry.exposure) ||
      ![entry.id, entry.package, entry.version, entry.remediation].every(
        isText
      ) ||
      !isPathList(entry.paths) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(entry.reviewBy)
    )
      return false;
    const deadline = new Date(`${entry.reviewBy}T00:00:00Z`);
    return (
      Number.isFinite(deadline.valueOf()) &&
      deadline.toISOString().slice(0, 10) === entry.reviewBy
    );
  })
)
  throw new Error("Invalid dependency advisory disposition");

const today = new Date().toISOString().slice(0, 10);
const findings = advisories.flatMap((advisory) =>
  advisory.findings.flatMap(({ version, paths, dev }) =>
    paths.map((path) => {
      const exposure =
        production || !dev
          ? "production"
          : path.startsWith(".>@react-router/fs-routes>")
            ? "build"
            : "development";
      const disposition = policy.find(
        (entry) =>
          entry.id === advisory.github_advisory_id &&
          entry.severity === advisory.severity &&
          entry.package === advisory.module_name &&
          entry.version === version &&
          entry.exposure === exposure &&
          entry.paths.includes(path)
      );
      const status = ["high", "critical"].includes(advisory.severity)
        ? "blocked"
        : !disposition
          ? "needs-review"
          : today >= disposition.reviewBy
            ? "expired"
            : "accepted";
      return {
        advisory: advisory.github_advisory_id,
        package: advisory.module_name,
        severity: advisory.severity,
        version,
        path,
        exposure,
        status,
        patchedVersions: advisory.patched_versions,
        ...(disposition && {
          reviewBy: disposition.reviewBy,
          remediation: disposition.remediation,
        }),
      };
    })
  )
);

console.log(JSON.stringify({ audit: report, findings }, null, 2));
for (const finding of findings) {
  console.error(
    `${finding.severity} ${finding.advisory} ${finding.path} ${finding.status}`
  );
}
if (
  findings.some(({ status }) => status === "blocked" || status === "expired")
) {
  process.exitCode = 1;
}
