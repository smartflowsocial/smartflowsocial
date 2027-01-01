import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

async function records(directory) {
  const files = await readdir(directory, { recursive: true });
  const manifests = files.filter((file) => file.endsWith("/evidence.json"));
  return new Map(
    await Promise.all(
      manifests.map(async (file) => [
        file.slice(0, -"/evidence.json".length),
        JSON.parse(await readFile(join(directory, file), "utf8")),
      ])
    )
  );
}

const [beforeDirectory, afterDirectory] = process.argv.slice(2);
const before = await records(beforeDirectory);
const after = await records(afterDirectory);
if (before.size === 0 || before.size !== after.size)
  throw new Error("Incomplete visual qualification pair");
console.log(
  "| Browser / theme / viewport / fixture | Route | Before | After | Screenshot | New serious or critical axe findings | Focus restoration |"
);
console.log("| --- | --- | --- | --- | --- | --- | --- |");
for (const [view, now] of after) {
  const previous = before.get(view);
  if (!previous) throw new Error(`Missing baseline for ${view}`);
  if (
    now.fixture === "settings-select" &&
    previous.accessibilityScope !== now.accessibilityScope
  )
    throw new Error(`Accessibility audit scope differs for ${view}`);
  const existing = new Set(
    previous.violations.flatMap(({ id, targets, locations }) =>
      (locations ?? targets).map((target) => JSON.stringify([id, target]))
    )
  );
  const additions = now.violations.flatMap(({ id, targets, locations }) =>
    (locations ?? targets)
      .filter((target) => !existing.has(JSON.stringify([id, target])))
      .map(() => id)
  );
  const changed =
    now.imageSha256 === previous.imageSha256 ? "Identical" : "Changed";
  const focus =
    now.focusRestored === undefined
      ? "—"
      : `${previous.focusRestored ? "Restored" : "Lost"} → ${now.focusRestored ? "Restored" : "Lost"}`;
  console.log(
    `| ${view} | ${now.route} | ${previous.commit.slice(0, 7)} | ${now.commit.slice(0, 7)} | ${changed} | ${[...new Set(additions)].join(", ") || "None"} | ${focus} |`
  );
  if (additions.length > 0 || now.focusRestored === false) process.exitCode = 1;
}
