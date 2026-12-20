import { spawnSync } from "node:child_process";

const audit = spawnSync("pnpm", ["audit", "--json"], {
  encoding: "utf8",
  maxBuffer: 32 * 1024 * 1024,
});
if (audit.error || audit.signal || ![0, 1].includes(audit.status)) {
  throw new Error("pnpm audit did not complete", {
    cause: audit.error ?? audit.stderr,
  });
}
const report = JSON.parse(audit.stdout);
const totals = report.metadata?.vulnerabilities;
if (
  !report.advisories ||
  !totals ||
  !Number.isInteger(totals.high) ||
  !Number.isInteger(totals.critical)
) {
  throw new Error("pnpm audit did not return an advisory report");
}
const advisories = Object.values(report.advisories);
if (audit.status === 1 && advisories.length === 0) {
  throw new Error(
    `pnpm audit failed without advisory results: ${audit.stderr}`
  );
}
process.stdout.write(audit.stdout);
for (const advisory of advisories) {
  console.error(
    `${advisory.severity} ${advisory.module_name} ${advisory.github_advisory_id}`
  );
}
if (totals.high > 0 || totals.critical > 0) process.exitCode = 1;
