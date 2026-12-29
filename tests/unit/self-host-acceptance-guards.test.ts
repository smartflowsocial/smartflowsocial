import { describe, expect, it } from "vitest";

import {
  databaseNameAccepted,
  redisIsolationProblem,
  removeJobWhenUnlocked,
} from "../../scripts/self-host-acceptance-guards.mjs";

describe("self-host acceptance guards", () => {
  it("accepts disposable database names and refuses the development database", () => {
    expect(databaseNameAccepted("cleanroom")).toBe(true);
    expect(databaseNameAccepted("smartflow_test")).toBe(true);
    expect(databaseNameAccepted("postgres")).toBe(false);
    expect(databaseNameAccepted("smartflow")).toBe(false);
  });

  it("refuses the development Redis port unless the caller isolates it", () => {
    expect(redisIsolationProblem("redis://127.0.0.1:6379", {})).toMatch(/6379/);
    expect(redisIsolationProblem("redis://127.0.0.1:6380", {})).toBeNull();
    expect(
      redisIsolationProblem("redis://127.0.0.1:6379", {
        CLEAN_ROOM_REDIS: "isolated",
      })
    ).toBeNull();
    expect(
      redisIsolationProblem("redis://127.0.0.1:6379", { CI: "true" })
    ).toBeNull();
  });

  it("retries a locked job removal until the worker releases it", async () => {
    let attempts = 0;
    const job = {
      remove: async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new Error(
            "Job post-123 could not be removed because it is locked by another worker"
          );
        }
      },
    };

    await removeJobWhenUnlocked(async () => job, {
      intervalMs: 1,
      sleep: async () => undefined,
    });

    expect(attempts).toBe(3);
  });

  it("does not retry a removal failure that is not a lock", async () => {
    const job = {
      remove: async () => {
        throw new Error("redis unavailable");
      },
    };

    await expect(
      removeJobWhenUnlocked(async () => job, {
        sleep: async () => undefined,
      })
    ).rejects.toThrow(/redis unavailable/);
  });
});
