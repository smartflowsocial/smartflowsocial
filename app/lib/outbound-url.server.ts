import { lookup } from "node:dns";
import type { LookupFunction } from "node:net";

import ipaddr from "ipaddr.js";
import { Agent } from "undici";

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
  const host = hostname.toLowerCase().replace(/^\[|\]|\.$/g, "");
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

const publicWebDispatcher = new Agent({
  connect: { lookup: publicOutboundLookup },
});
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_PUBLIC_REDIRECTS = 3;

export function isAllowedPublicResourceUrl(
  url: URL,
  allowHttp = false
): boolean {
  return (
    !url.port &&
    isAllowedOutboundUrl(url.href, { allowInsecureHttp: allowHttp })
  );
}

/** Enforce the destination policy on each hop and on the IP used by the socket. */
export async function fetchPublicResource(
  start: URL,
  options: {
    timeoutMs: number;
    method?: "HEAD";
    headers: HeadersInit;
    allowHttp?: boolean;
    allowsUrl?: (url: URL) => boolean;
  }
): Promise<Response | null> {
  const signal = AbortSignal.timeout(options.timeoutMs);
  let url = start;
  for (let hop = 0; hop <= MAX_PUBLIC_REDIRECTS; hop += 1) {
    if (
      !isAllowedPublicResourceUrl(url, options.allowHttp) ||
      options.allowsUrl?.(url) === false
    )
      return null;

    const requestOptions = {
      dispatcher: publicWebDispatcher,
      method: options.method,
      redirect: "manual" as const,
      headers: options.headers,
      signal,
    };
    const response = await fetch(url.href, requestOptions);
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    if (options.method === "HEAD") return null;

    const location = response.headers.get("location");
    await response.body?.cancel();
    const next = location && URL.parse(location, url);
    if (!next) return null;
    url = next;
  }
  return null;
}

/** Bound the decoded bytes even when no response size was declared. */
export async function readBoundedResource(
  response: Pick<Response, "body" | "headers">,
  limit: number
): Promise<Buffer | null> {
  const body = response.body;
  if (!body) return Buffer.alloc(0);
  if (Number(response.headers.get("content-length")) > limit) {
    await body.cancel();
    return null;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, total);
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}
