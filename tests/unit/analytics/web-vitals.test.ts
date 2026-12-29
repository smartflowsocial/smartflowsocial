import { register } from "prom-client";
import { RouterContextProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

import { recordMobileVital } from "~/features/analytics/data/analytics-quality.server";
import { getUserId } from "~/features/auth/session.server";
import { action } from "~/routes/api.web-vitals";

vi.mock("~/features/auth/session.server", () => ({ getUserId: vi.fn() }));
vi.mock("~/features/analytics/data/analytics-quality.server", () => ({
  recordMobileVital: vi.fn(),
}));

const origin = "http://localhost:3000";
const report = {
  scope: "analytics-document",
  name: "INP",
  device: "mobile",
  value: 160,
};

function send(body: unknown, from: string | null = origin) {
  const headers = from ? { origin: from } : undefined;
  const request = new Request(`${origin}/api/web-vitals`, {
    method: "POST",
    body: JSON.stringify(body),
    headers,
  });
  return action({
    request,
    params: {},
    context: new RouterContextProvider(),
    url: new URL(request.url),
    pattern: "/api/web-vitals",
  });
}

afterEach(() => vi.clearAllMocks());

it("observes a signed-in Analytics report in seconds with bounded labels", async () => {
  vi.mocked(getUserId).mockResolvedValue("private-account-id");
  expect((await send(report)).status).toBe(204);
  expect(recordMobileVital).toHaveBeenCalledWith("INP", 160);
  const metrics = await register.metrics();
  expect(metrics).toContain(
    'analytics_document_web_vital_seconds_bucket{le="0.2",metric="INP",device="mobile"} 1'
  );
  expect(metrics).toContain(
    'analytics_document_web_vital_seconds_sum{metric="INP",device="mobile"} 0.16'
  );
  expect(metrics).not.toContain("private-account-id");
});

it("rejects foreign beacons, anonymous users, and private or invalid fields", async () => {
  vi.mocked(getUserId).mockResolvedValue(undefined);
  expect((await send(report, "https://other.invalid")).status).toBe(403);
  expect((await send(report, null)).status).toBe(403);
  expect((await send(report)).status).toBe(401);
  expect((await send({ ...report, name: "CLS" })).status).toBe(400);
  expect((await send({ ...report, value: -1 })).status).toBe(400);
  expect((await send({ ...report, value: 120001 })).status).toBe(400);
  expect((await send({ ...report, event: "1".repeat(64) })).status).toBe(400);
  expect(recordMobileVital).not.toHaveBeenCalled();
});

it("keeps desktop reports out of the durable mobile sample", async () => {
  vi.mocked(getUserId).mockResolvedValue("private-account-id");
  expect((await send({ ...report, device: "other" })).status).toBe(204);
  expect(recordMobileVital).not.toHaveBeenCalled();
  vi.mocked(recordMobileVital).mockRejectedValueOnce(new Error("unavailable"));
  expect((await send(report)).status).toBe(204);
});

it("validates and limits the public telemetry payload", async () => {
  expect(
    (await send({ name: "CLS", value: 0.1, rating: "good" }, null)).status
  ).toBe(200);
  expect((await send({ name: "unregistered", value: 5 })).status).toBe(400);
  expect(
    (await send({ name: "LCP", value: 1, path: "/".repeat(2200) })).status
  ).toBe(413);
});
