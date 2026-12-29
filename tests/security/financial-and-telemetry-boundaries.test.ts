import { RouterContextProvider, redirect } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  recordErrorMetric,
  resetErrorMetrics,
} from "~/lib/error-metrics.server";
import { ValidationError } from "~/lib/errors";
import { loader as errorMetrics } from "~/routes/api.error-metrics";
import { action as legacyZapPayment } from "~/routes/api.zap-pay";

const { admin, auth, decryptWallet } = vi.hoisted(() => ({
  admin: "a".repeat(64),
  auth: { getUserId: vi.fn(), requireSession: vi.fn() },
  decryptWallet: vi.fn(),
}));

vi.mock("~/features/auth/auth.server", () => auth);
vi.mock(import("~/lib/env.server"), async (importOriginal) => {
  const { env } = await importOriginal();
  return { env: { ...env, ADMIN_NPUBS: admin } };
});
vi.mock("~/features/user", () => ({ getDecryptedUserNWC: decryptWallet }));

function args(path: string, method = "GET") {
  const url = new URL(path, "https://example.test");
  return {
    request: new Request(url, { method, headers: { Origin: url.origin } }),
    url,
    context: new RouterContextProvider(),
    params: {},
    pattern: url.pathname,
  };
}

afterEach(() => {
  resetErrorMetrics();
});

describe("financial and telemetry access boundaries", () => {
  it("does not grant legacy zap spending authority to a signed-in user", async () => {
    auth.getUserId.mockResolvedValue("fixture-user");

    const result = await legacyZapPayment(args("/api/zap-pay", "POST"));

    expect(result.status).toBe(400);
    expect(await result.json()).toEqual({ code: "NO_NWC" });
    expect(decryptWallet).not.toHaveBeenCalled();
  });

  it("rejects telemetry access without a session or operator permission", async () => {
    auth.requireSession.mockRejectedValueOnce(redirect("/login"));
    await expect(
      errorMetrics(args("/api/error-metrics"))
    ).rejects.toMatchObject({ status: 302 });

    auth.requireSession.mockResolvedValueOnce({ pubkey: "b".repeat(64) });
    const result = await errorMetrics(args("/api/error-metrics?summary=true"));
    expect(result.status).toBe(403);
  });

  it("returns counts without raw error messages or context to operators", async () => {
    auth.requireSession.mockResolvedValueOnce({ pubkey: admin });
    recordErrorMetric(
      new ValidationError("Private fixture message", {
        data: "Private fixture context",
      })
    );

    const result = await errorMetrics(args("/api/error-metrics?summary=true"));
    expect(result.status).toBe(200);
    const body = await result.text();
    expect(JSON.parse(body)).toMatchObject({
      summary: { totalErrors: 1, recentErrors: [] },
    });
    expect(body).not.toContain("Private fixture");
  });
});
