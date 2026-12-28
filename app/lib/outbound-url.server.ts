import { lookup } from "node:dns";
import type { LookupFunction } from "node:net";

import ipaddr from "ipaddr.js";

function isPublicAddress(address: string): boolean {
  return (
    ipaddr.isValid(address) && ipaddr.process(address).range() === "unicast"
  );
}

/** Restrict the addresses the HTTP connection can use to the ones we checked. */
export const publicOutboundLookup: LookupFunction = (
  hostname,
  options,
  done
) => {
  lookup(hostname, { all: true }, (error, addresses) => {
    if (error) {
      done(error, "");
      return;
    }
    const selected = addresses.find(
      ({ family }) => !options.family || family === options.family
    );
    if (
      !selected ||
      addresses.some(({ address }) => !isPublicAddress(address))
    ) {
      done(
        new Error(
          "Outbound host does not resolve exclusively to public addresses"
        ),
        ""
      );
      return;
    }
    if (options.all) {
      done(null, addresses);
      return;
    }
    done(null, selected.address, selected.family);
  });
};

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }
  if (/^\d+$/.test(host)) return true;
  return ipaddr.isValid(host) && !isPublicAddress(host);
}

/**
 * True when the URL is safe to fetch from the server.
 * Private and link-local hosts are rejected unless `allowPrivate` is set.
 * Plain HTTP is rejected in production unless `allowInsecureHttp` is set.
 */
export function isAllowedOutboundUrl(
  raw: string,
  options?: { allowPrivate?: boolean; allowInsecureHttp?: boolean }
): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  const https = url.protocol === "https:";
  const http = url.protocol === "http:";
  if (!https && !(http && options?.allowInsecureHttp)) return false;
  if (!options?.allowPrivate && isBlockedHostname(url.hostname)) return false;
  return true;
}
