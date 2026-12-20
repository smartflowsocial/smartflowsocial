import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

let bin: string | undefined;

afterEach(() => {
  if (bin) rmSync(bin, { recursive: true, force: true });
});

function runTypecheck(compiler: string) {
  bin = mkdtempSync(join(tmpdir(), "sfs-typecheck-"));
  writeFileSync(join(bin, "tsc"), `#!/bin/bash\n${compiler}\n`, {
    mode: 0o755,
  });
  return spawnSync("bash", ["scripts/typecheck.sh"], {
    env: { ...process.env, PATH: [bin, process.env["PATH"]].join(delimiter) },
    encoding: "utf8",
    timeout: 5000,
  });
}

describe("typecheck process status", () => {
  it("passes if both compilers complete successfully", () => {
    expect(runTypecheck("exit 0").status).toBe(0);
  });

  it.each(["exit 87", "kill -TERM $$"])(
    "fails on compiler failure without a TypeScript diagnostic: %s",
    (compiler) => {
      const result = runTypecheck(compiler);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("app TypeScript check failed");
      expect(result.stderr).toContain("e2e TypeScript check failed");
    }
  );

  it("fails on e2e diagnostics and preserves the compiler output", () => {
    const result = runTypecheck(
      'if [ "$2" = "-p" ]; then echo "fixture.ts: error TS2322: type mismatch"; exit 2; fi'
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("error TS2322: type mismatch");
  });
});
