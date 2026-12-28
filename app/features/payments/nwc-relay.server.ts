import { NWCClient } from "@getalby/sdk";
import WebSocket from "ws";

import { resolveDeploymentMode } from "~/lib/deployment-mode";
import {
  isAllowedOutboundUrl,
  publicOutboundLookup,
} from "~/lib/outbound-url.server";

class NwcRelaySocket extends WebSocket {
  constructor(address: string) {
    const deployment = resolveDeploymentMode(process.env);
    const allowPrivate =
      deployment.ok &&
      deployment.mode === "self-hosted" &&
      process.env["NWC_ALLOW_PRIVATE_RELAYS"] === "true";
    const url = new URL(address);
    if (
      (url.protocol !== "wss:" && !(allowPrivate && url.protocol === "ws:")) ||
      !isAllowedOutboundUrl(url.href.replace(/^ws/, "http"), {
        allowPrivate,
        allowInsecureHttp: allowPrivate,
      })
    ) {
      throw new Error("Wallet relay must use a supported public WebSocket URL");
    }
    super(url, {
      followRedirects: false,
      lookup: allowPrivate ? undefined : publicOutboundLookup,
    });
  }
}

/** Use the restricted connector for wallet credentials supplied by an account. */
export function createUserNwcClient(nwcUrl: string): NWCClient {
  return new NWCClient({
    nostrWalletConnectUrl: nwcUrl,
    websocketImplementation:
      NwcRelaySocket as unknown as typeof globalThis.WebSocket,
  });
}
