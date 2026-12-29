import {
  UploadErrorCodes,
  defaultMessageForUploadError,
  enrichFailedUploadResult,
  type UploadErrorCode,
} from "./upload-error-codes";
import { inferMimeTypeFromFileName } from "./upload-file-utils";
import {
  uploadFile as uploadFileLegacy,
  uploadMultipleFiles as uploadMultipleFilesLegacy,
} from "./upload.client";

/** Trimmed non-empty string, else undefined  -  use with `??` instead of `||` for MIME fallbacks. */
function nonemptyMime(value: string | undefined | null): string | undefined {
  if (value == null) return undefined;
  const t = value.trim();
  return t !== "" ? t : undefined;
}

function intentMimeTypeForFile(file: File): string {
  return (
    nonemptyMime(file.type) ??
    nonemptyMime(inferMimeTypeFromFileName(file.name)) ??
    "application/octet-stream"
  );
}

function commitMimeTypeForFile(
  fromResult: string | undefined,
  file: File
): string {
  return (
    nonemptyMime(fromResult) ??
    nonemptyMime(file.type) ??
    nonemptyMime(inferMimeTypeFromFileName(file.name)) ??
    "application/octet-stream"
  );
}

interface LegacyUploadResult {
  success: boolean;
  code?: UploadErrorCode;
  file?: {
    url: string;
    size: number;
    name: string;
    extension: string;
    sha256?: string;
    mimeType?: string;
    provider:
      | "S3"
      | "BLOSSOM_PRIMAL"
      | "BLOSSOM_BLOSSTR"
      | "BLOSSOM_SFS"
      | "BLOSSOM_CUSTOM";
  };
  error?: string;
}

interface IntentResponse {
  intentId: string;
  provider:
    | "S3"
    | "BLOSSOM_PRIMAL"
    | "BLOSSOM_BLOSSTR"
    | "BLOSSOM_SFS"
    | "BLOSSOM_CUSTOM";
  customBlossomUrl: string | null;
  enableMirrorBlossom: boolean;
  mirrorUploadUrls: string[];
  files: Array<{
    intentFileId: string;
    fileName: string;
    size: number;
    mimeType: string;
    lane: "server_upload" | "direct_client_upload";
    uploadEndpoint: string;
  }>;
}

async function createIntent(files: File[]): Promise<IntentResponse | null> {
  try {
    let selectedProvider: string | undefined;
    try {
      const { getUploadProvider } = await import("~/lib/query");
      selectedProvider = (await getUploadProvider()).provider;
    } catch {
      selectedProvider = undefined;
    }
    const response = await fetch("/api/media/intents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        selectedProvider,
        files: files.map((file) => ({
          fileName: file.name,
          size: file.size,
          mimeType: intentMimeTypeForFile(file),
        })),
      }),
    });
    if (!response.ok) return null;
    return (await response.json()) as IntentResponse;
  } catch {
    return null;
  }
}

async function commitUploads(
  results: LegacyUploadResult[],
  originalFiles: File[],
  intentId?: string
): Promise<Array<{ resultIndex: number; finalUrl: string }>> {
  const items = results
    .map((result, index) => {
      if (
        !result.success ||
        !result.file ||
        result.file.provider === "BLOSSOM_SFS"
      )
        return null;
      const file = originalFiles[index];
      if (!file) return null;
      return {
        resultIndex: index,
        fileName: file.name,
        url: result.file.url,
        size: result.file.size,
        mimeType: commitMimeTypeForFile(result.file.mimeType, file),
        provider: result.file.provider,
        sha256: result.file.sha256,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
  if (items.length === 0) return [];
  const response = await fetch("/api/media/commit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      intentId,
      items: items.map((item) => ({
        fileName: item.fileName,
        url: item.url,
        size: item.size,
        mimeType: item.mimeType,
        provider: item.provider,
        sha256: item.sha256,
      })),
    }),
  }).catch(() => null);
  if (!response?.ok) return [];

  const payload = (await response.json().catch(() => ({}))) as {
    committed?: Array<{ assetId: string }>;
  };
  const committed = Array.isArray(payload.committed) ? payload.committed : [];
  return committed
    .map((entry, idx) => {
      const item = items[idx];
      if (!item || !entry.assetId) return null;
      const finalUrl = item.url;
      return {
        resultIndex: item.resultIndex,
        finalUrl,
      };
    })
    .filter(
      (entry): entry is { resultIndex: number; finalUrl: string } => !!entry
    );
}

function markMissingCommitsAsFinalizeFailed(
  results: LegacyUploadResult[],
  committed: Array<{ resultIndex: number; finalUrl: string }>
): void {
  const indices = new Set(committed.map((c) => c.resultIndex));
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (
      r?.success &&
      r.file &&
      r.file.provider !== "BLOSSOM_SFS" &&
      !indices.has(i)
    ) {
      const failed = enrichFailedUploadResult({
        success: false,
        error: defaultMessageForUploadError(
          UploadErrorCodes.UPLOAD_FINALIZE_FAILED
        ),
        code: UploadErrorCodes.UPLOAD_FINALIZE_FAILED,
      });
      results[i] = { ...failed, file: undefined };
    }
  }
}

export async function upload(file: File): Promise<LegacyUploadResult> {
  const intent = await createIntent([file]);
  const result = await uploadFileLegacy(file, {
    context: intent
      ? {
          intentId: intent.intentId,
          provider: intent.provider,
          customBlossomUrl: intent.customBlossomUrl,
          enableMirrorBlossom: intent.enableMirrorBlossom,
          mirrorUploadUrls: intent.mirrorUploadUrls,
        }
      : undefined,
  });
  const committed = intent
    ? await commitUploads([result], [file], intent.intentId)
    : [];
  if (intent) markMissingCommitsAsFinalizeFailed([result], committed);
  const finalUrl = committed[0]?.finalUrl;
  if (finalUrl && result.success && result.file) {
    result.file.url = finalUrl;
  }
  return result;
}

export async function uploadMany(
  files: File[],
  onProgress?: (current: number, total: number, fileName: string) => void
): Promise<LegacyUploadResult[]> {
  const intent = await createIntent(files);
  const results = await uploadMultipleFilesLegacy(files, onProgress, {
    context: intent
      ? {
          intentId: intent.intentId,
          provider: intent.provider,
          customBlossomUrl: intent.customBlossomUrl,
          enableMirrorBlossom: intent.enableMirrorBlossom,
          mirrorUploadUrls: intent.mirrorUploadUrls,
        }
      : undefined,
  });
  const committed = intent
    ? await commitUploads(results, files, intent.intentId)
    : [];
  if (intent) markMissingCommitsAsFinalizeFailed(results, committed);
  for (const entry of committed) {
    const result = results[entry.resultIndex];
    if (result?.success && result.file) {
      result.file.url = entry.finalUrl;
    }
  }
  return results;
}
