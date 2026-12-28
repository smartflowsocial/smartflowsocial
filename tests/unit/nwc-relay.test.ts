import type * as nodeDns from "node:dns";
import { once } from "node:events";

import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";

import { createUserNwcClient } from "~/features/payments/nwc-relay.server";

const { dnsLookup } = vi.hoisted(() => ({ dnsLookup: vi.fn() }));

vi.mock("node:dns", async (original) => ({
  ...(await original<typeof nodeDns>()),
  lookup: dnsLookup,
}));

function clientFor(relay: string) {
  const uri = new URL(`nostr+walletconnect://${"a1".repeat(32)}`);
  uri.searchParams.set("relay", relay);
  uri.searchParams.set("secret", "2".repeat(64));
  return createUserNwcClient(uri.href);
}

afterEach(() => {
  vi.unstubAllEnvs();
  dnsLookup.mockReset();
});

describe("server-side wallet relay connections", () => {
  it("rejects private relay addresses even with the override set in hosted mode", async () => {
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "hosted");
    vi.stubEnv("NWC_ALLOW_PRIVATE_RELAYS", "true");
    const relay = "wss://127.0.0.1:1";
    const client = clientFor(relay);
    try {
      await expect(client.pool.ensureRelay(relay)).rejects.toThrow(
        "public WebSocket URL"
      );
      expect(dnsLookup).not.toHaveBeenCalled();
    } finally {
      client.close();
    }
  });

  it("uses the checked DNS results on the real SDK connection", async () => {
    const relay = "wss://wallet-relay.test";
    dnsLookup.mockImplementationOnce(
      (
        _hostname: string,
        _options: nodeDns.LookupAllOptions,
        callback: (
          error: Error | null,
          addresses: nodeDns.LookupAddress[]
        ) => void
      ) => {
        callback(null, [{ address: "127.0.0.1", family: 4 }]);
      }
    );
    const client = clientFor(relay);
    try {
      await expect(client.pool.ensureRelay(relay)).rejects.toThrow();
      expect(dnsLookup).toHaveBeenCalledExactlyOnceWith(
        "wallet-relay.test",
        { all: true },
        expect.any(Function)
      );
    } finally {
      client.close();
    }
  });

  it("can connect to a local test relay with the self-hosted operator override", async () => {
    vi.stubEnv("APP_URL", "http://localhost:3080");
    vi.stubEnv("COOLIFY_URL", "");
    vi.stubEnv("SFS_DEPLOYMENT_MODE", "self_hosted");
    vi.stubEnv("NWC_ALLOW_PRIVATE_RELAYS", "true");
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing TCP address");
    const relay = `ws://127.0.0.1:${address.port}`;
    const client = clientFor(relay);
    try {
      const connected = await client.pool.ensureRelay(relay);
      expect(connected.connected).toBe(true);
    } finally {
      client.close();
      for (const socket of server.clients) socket.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
