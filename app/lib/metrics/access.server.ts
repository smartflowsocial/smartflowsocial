import type { IncomingMessage } from "node:http";

import ipaddr from "ipaddr.js";

import { secretsMatch } from "../secret-match.server";

function matchesIp(address: string, entry: string): boolean {
  try {
    const peer = ipaddr.process(address);
    if (!entry.includes("/")) {
      return peer.toString() === ipaddr.process(entry).toString();
    }
    const [range, bits] = ipaddr.parseCIDR(entry);
    return peer.kind() === range.kind() && peer.match(range, bits);
  } catch {
    return false;
  }
}

export function metricsDenialStatus(
  request: Pick<IncomingMessage, "url" | "headers"> & {
    socket: Pick<IncomingMessage["socket"], "remoteAddress">;
  },
  config: {
    NODE_ENV?: string;
    METRICS_TOKEN?: string;
    METRICS_ALLOWED_IPS?: string;
  }
): 401 | 403 | null {
  const token = config.METRICS_TOKEN?.trim();
  const allowlist = config.METRICS_ALLOWED_IPS?.trim();
  if (!token && !allowlist) {
    return config.NODE_ENV === "production" ? 401 : null;
  }

  if (token) {
    const queryToken = new URL(
      request.url ?? "/",
      "http://localhost"
    ).searchParams.get("token");
    const bearer = request.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
    if (!secretsMatch(queryToken ?? bearer, token)) return 401;
  }

  // This listener is for internal monitoring. Forwarded headers cannot attest
  // to the peer's identity. A scrape proxy should authenticate with a token.
  if (
    allowlist &&
    !allowlist
      .split(",")
      .some((entry) =>
        matchesIp(request.socket.remoteAddress ?? "", entry.trim())
      )
  ) {
    return 403;
  }

  return null;
}
