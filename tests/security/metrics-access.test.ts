import type { IncomingMessage } from "node:http";

import { describe, expect, it } from "vitest";

import { metricsDenialStatus } from "~/lib/metrics/access.server";

function request(address: string, headers: IncomingMessage["headers"] = {}) {
  return {
    url: "/metrics",
    headers,
    socket: { remoteAddress: address },
  };
}

describe("metrics access", () => {
  it("fails closed in production without protection", () => {
    expect(
      metricsDenialStatus(request("127.0.0.1"), { NODE_ENV: "production" })
    ).toBe(401);
    expect(
      metricsDenialStatus(request("127.0.0.1"), { NODE_ENV: "test" })
    ).toBeNull();
  });

  it("uses the actual peer address and ignores forwarded headers", () => {
    const config = {
      NODE_ENV: "production",
      METRICS_ALLOWED_IPS: "10.5.0.0/24",
    };
    expect(
      metricsDenialStatus(
        request("127.0.0.1", {
          "x-forwarded-for": "10.5.0.3",
          "x-real-ip": "10.5.0.3",
        }),
        config
      )
    ).toBe(403);
    expect(metricsDenialStatus(request("::ffff:10.5.0.3"), config)).toBeNull();
  });

  it("requires both configured controls and safely rejects invalid secrets", () => {
    const config = {
      NODE_ENV: "production",
      METRICS_TOKEN: "metrics-fixture",
      METRICS_ALLOWED_IPS: "127.0.0.1",
    };
    expect(
      metricsDenialStatus(
        request("127.0.0.1", { authorization: "Bearer mé trics-fixtur" }),
        config
      )
    ).toBe(401);
    expect(
      metricsDenialStatus(
        request("10.0.0.2", { authorization: "Bearer metrics-fixture" }),
        config
      )
    ).toBe(403);
    expect(
      metricsDenialStatus(
        request("127.0.0.1", { authorization: "Bearer metrics-fixture" }),
        config
      )
    ).toBeNull();
  });
});
