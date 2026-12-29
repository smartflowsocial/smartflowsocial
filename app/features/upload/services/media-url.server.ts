import type { loadUploadProviderSettings } from "~/features/user";
import { env } from "~/lib/env.server";
import { fetchPublicResource } from "~/lib/outbound-url.server";

import { evaluateMediaPolicy } from "./media-policy.server";

type ProviderSettings = Awaited<ReturnType<typeof loadUploadProviderSettings>>;

export function parseMediaUrl(raw: string): URL | null {
  const url = URL.parse(raw);
  if (
    url?.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return null;
  return url;
}

function providerBases(provider: string, settings?: ProviderSettings) {
  switch (provider) {
    case "BLOSSOM_PRIMAL":
      return ["https://blossom.primal.net"];
    case "BLOSSOM_BLOSSTR":
      return ["https://blosstr.com"];
    case "BLOSSOM_SFS":
      return [
        env.BLOSSOM_SFS_PUBLIC_URL ||
          (parseMediaUrl(env.BLOSSOM_SFS_API_URL ?? "")?.href ===
          "https://blossom-api.smartflow.social/"
            ? "https://blossom.smartflow.social"
            : env.BLOSSOM_SFS_API_URL),
      ];
    case "BLOSSOM_CUSTOM":
      return [settings?.customBlossomUrl];
    case "BLOSSOM_MIRROR":
      return settings?.enableMirrorBlossom ? settings.mirrorUploadUrls : [];
    default:
      return [];
  }
}

export function blossomMediaUrl(
  raw: string,
  sha256: string | null,
  provider: string,
  settings?: ProviderSettings
): URL | null {
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return null;
  const url = parseMediaUrl(raw);
  if (!url) return null;
  const providers = providerBases(provider, settings);
  // An operator may specify the CDN used by a configured compatibility provider.
  const mappings = (env.BLOSSOM_COMPAT_CDN_BASES ?? "").split(",");
  const configured = new Set(providers);
  for (const mapping of mappings) {
    const [uploadBase, cdnBase] = mapping.trim().split("=");
    if (
      cdnBase &&
      providers.some((base) => base?.replace(/\/+$/, "") === uploadBase)
    ) {
      configured.add(cdnBase);
    }
  }
  for (const rawBase of configured) {
    const base = rawBase && parseMediaUrl(rawBase);
    if (!base || base.origin !== url.origin) continue;
    const prefix = base.pathname.replace(/\/+$/, "") + "/";
    if (!url.pathname.startsWith(prefix)) continue;
    const object = url.pathname.slice(prefix.length);
    if (
      object === sha256 ||
      (object.startsWith(sha256 + ".") &&
        /^[a-z0-9]{1,8}$/i.test(object.slice(65)))
    ) {
      return url;
    }
  }
  return null;
}

export async function inspectExternalBlossomObject(url: URL) {
  const response = await fetchPublicResource(url, {
    method: "HEAD",
    timeoutMs: 3000,
    headers: {},
    allowsUrl: (candidate) => candidate.href === url.href,
  }).catch(() => null);
  if (!response?.ok) return null;

  const header = response.headers.get("content-length");
  const size = header === null ? NaN : Number(header);
  const mimeType = response.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (
    !mimeType ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    !evaluateMediaPolicy({ mimeType, sizeBytes: size }).allowed
  )
    return null;

  return { size, mimeType };
}
