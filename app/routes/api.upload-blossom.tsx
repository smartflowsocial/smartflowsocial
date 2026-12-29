import type { ActionFunctionArgs } from "react-router";

import { requireUserId } from "~/features/auth/auth.server";
import {
  blossomMediaUrl,
  createMediaIfMissing,
  inspectExternalBlossomObject,
  recordBlossomCompatUsage,
} from "~/features/upload";
import { loadUploadProviderSettings } from "~/features/user";
import { withCSRFProtection } from "~/lib/csrf.server";
import { ValidationError, AuthorizationError } from "~/lib/errors";
import { jsonResponse } from "~/lib/http/json-response";

type AssertFunction = (
  condition: boolean,
  message: string,
  context?: Record<string, unknown>
) => asserts condition;

interface ParsedUploadTags {
  url: string;
  sha256: string;
  size: number;
  mimeType: string;
}

function normalizeTags(payload: unknown): string[][] {
  const candidate = payload as { tags?: unknown } | null;
  if (Array.isArray(candidate?.tags)) return candidate.tags as string[][];
  if (Array.isArray(payload)) return payload as string[][];
  return [];
}

function parseUploadTags(
  tags: string[][],
  assert: AssertFunction
): ParsedUploadTags {
  const urlTag = tags.find(
    (tag: string[]) => Array.isArray(tag) && tag[0] === "url"
  );
  const hashTag = tags.find(
    (tag: string[]) => Array.isArray(tag) && (tag[0] === "x" || tag[0] === "ox")
  );
  const sizeTag = tags.find(
    (tag: string[]) => Array.isArray(tag) && tag[0] === "size"
  );
  const mimeTypeTag = tags.find(
    (tag: string[]) => Array.isArray(tag) && tag[0] === "m"
  );

  assert(
    !!(urlTag && hashTag && sizeTag && urlTag[1] && hashTag[1] && sizeTag[1]),
    "Invalid Blossom upload data - missing required tags (url, x/ox, size)",
    {
      hasUrlTag: !!urlTag,
      hasHashTag: !!hashTag,
      hasSizeTag: !!sizeTag,
      tagsCount: tags.length,
    }
  );

  const size = Number(sizeTag[1]);
  return {
    url: urlTag[1],
    sha256: hashTag[1],
    size,
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- Ternary preserves empty strings; ?? would incorrectly treat "" as falsy
    mimeType: mimeTypeTag?.[1] ? mimeTypeTag[1] : "application/octet-stream",
  };
}

async function persistMirrorMetadata(
  userId: string,
  mirrors: unknown,
  sha256: string,
  settings: Awaited<ReturnType<typeof loadUploadProviderSettings>>
): Promise<void> {
  if (!Array.isArray(mirrors) || !settings.enableMirrorBlossom) return;
  const accepted = new Set<string>();
  for (const entry of mirrors.slice(0, settings.mirrorUploadUrls.length)) {
    if (!entry || typeof entry !== "object") continue;
    const mirror = entry as Record<string, unknown>;
    if (mirror["success"] !== true || typeof mirror["url"] !== "string")
      continue;
    const url = blossomMediaUrl(
      mirror["url"],
      sha256,
      "BLOSSOM_MIRROR",
      settings
    );
    if (!url || accepted.has(url.href)) continue;
    accepted.add(url.href);
    const metadata = await inspectExternalBlossomObject(url);
    if (!metadata) continue;
    const persisted = await createMediaIfMissing({
      userId,
      url: url.href,
      sha256,
      ...metadata,
      provider: "BLOSSOM_MIRROR",
    });
    if (persisted.created)
      await recordBlossomCompatUsage(userId, metadata.size);
  }
}

export const action = withCSRFProtection(
  async ({ request }: ActionFunctionArgs) => {
    try {
      const errorHandler = await import("~/lib/error-handler.server");
      const assert: AssertFunction = errorHandler.assert;
      const { createSuccessResponse } = errorHandler;

      // Ensure user is authenticated
      const userId = await requireUserId(request);

      // Check if user has any Blossom provider as their preferred upload provider
      const settings = await loadUploadProviderSettings(userId);
      const uploadProvider = settings.provider;
      if (!uploadProvider.includes("BLOSSOM")) {
        throw new AuthorizationError(
          "Blossom uploads not enabled for this user",
          {
            userId,
            uploadProvider,
          }
        );
      }

      // Parse the incoming data from client-side Blossom upload
      let data: { tags?: unknown; fileName?: string; mirrors?: unknown };
      try {
        data = (await request.json()) as {
          tags?: unknown;
          fileName?: string;
          mirrors?: unknown;
        };
      } catch (error) {
        throw new ValidationError("Invalid JSON in request body", {
          originalError: error instanceof Error ? error.message : String(error),
        });
      }

      const tags = normalizeTags(data);

      assert(
        Array.isArray(tags) && tags.length > 0,
        "Invalid Blossom upload data - tags must be an array",
        { tagsType: typeof tags, isArray: Array.isArray(tags) }
      );

      const parsedTags = parseUploadTags(tags, assert);
      const { sha256 } = parsedTags;
      const target = blossomMediaUrl(
        parsedTags.url,
        sha256,
        uploadProvider,
        settings
      );
      if (!target) throw new ValidationError("Invalid media destination");
      let fileSize = parsedTags.size;
      let mimeType = parsedTags.mimeType;
      if (uploadProvider !== "BLOSSOM_SFS") {
        const metadata = await inspectExternalBlossomObject(target);
        if (!metadata || metadata.size !== fileSize) {
          throw new ValidationError(
            "No matching media uploaded to the provider"
          );
        }
        ({ size: fileSize, mimeType } = metadata);
        const persisted = await createMediaIfMissing({
          userId,
          url: target.href,
          sha256,
          ...metadata,
          provider: uploadProvider,
        });
        if (persisted.created) await recordBlossomCompatUsage(userId, fileSize);
      }
      // The tokenized gateway commits hosted media with the reservation's owner.
      // Its browser callback is only used to register compatibility mirrors.
      await persistMirrorMetadata(userId, data.mirrors, sha256, settings);

      // Return success response with processed data
      // This matches the S3 upload response format for compatibility
      return createSuccessResponse({
        file: {
          url: target.href,
          size: fileSize,
          name: data.fileName ?? `blossom-${sha256.substring(0, 8)}`,
          extension: data.fileName ? data.fileName.split(".").pop() : "bin",
          sha256,
          mimeType,
          provider: uploadProvider,
        },
      });
    } catch (error) {
      // If error is a Response (e.g., redirect from requireUserId), return it
      if (error instanceof Response) {
        return error;
      }
      // Use dynamic import to avoid bundling issues
      const { handleActionError } = await import("~/lib/error-handler.server");
      return handleActionError(error);
    }
  }
);

// Handle preflight requests for CORS
export async function loader() {
  return jsonResponse({ message: "Blossom Upload API" });
}
