import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import type { FileUpload } from "@remix-run/form-data-parser";
import { v4 as uuidv4 } from "uuid";

import { ownedKeyEmbeddedInPath } from "~/features/user/account-object-cleanup";
import { env } from "~/lib/env.server";
import { logError } from "~/lib/error-logger.server";

import { parseMediaUrl } from "./services/media-url.server";
import { createMedia } from "./services/media.server";
import { validateUpload, getS3ContentType } from "./validation.server";

const ERROR_UPLOAD_VALIDATION_FAILED = "Upload validation failed";

/** Cache-Control for uploaded objects (1 year; keys are unique so content is immutable). */
const S3_CACHE_CONTROL = "public, max-age=31536000";

type UploadStream = AsyncIterable<Uint8Array>;

function buildPublicS3Url(key: string): string {
  const cdnBase = env.STORAGE_CDN_URL?.trim();
  if (cdnBase) {
    return `${cdnBase.replace(/\/+$/, "")}/${key}`;
  }
  return `https://${String(env.STORAGE_BUCKET ?? "")}.s3.${String(env.STORAGE_REGION ?? "")}.amazonaws.com/${key}`;
}

export function ownedS3MediaUrl(raw: string, userId: string): URL | null {
  const url = parseMediaUrl(raw);
  if (!url || !env.STORAGE_BUCKET || !env.STORAGE_REGION) return null;
  const key = ownedKeyEmbeddedInPath(url.href, userId);
  if (!key) return null;
  const defaultUrl = `https://${env.STORAGE_BUCKET}.s3.${env.STORAGE_REGION}.amazonaws.com/${key}`;
  if (
    url.href !== URL.parse(buildPublicS3Url(key))?.href &&
    url.href !== URL.parse(defaultUrl)?.href
  )
    return null;
  return url;
}

const uploadStreamToS3 = async (
  stream: UploadStream,
  key: string,
  s3Client: S3Client,
  filename: string,
  contentType?: string
) => {
  // Convert stream to buffer (required for MIME type detection)
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const buffer = Buffer.concat(chunks);

  // Validate upload (MIME type and size)
  const validation = await validateUpload(buffer, filename, contentType);
  if (!validation.valid) {
    throw new Error(validation.error ?? ERROR_UPLOAD_VALIDATION_FAILED);
  }

  // Get normalized content type
  const s3ContentType = getS3ContentType(validation.detectedMimeType!);

  const params = {
    Bucket: env.STORAGE_BUCKET!,
    Key: key,
    Body: buffer,
    ContentType: s3ContentType,
    // Server-side encryption
    ServerSideEncryption: "AES256" as const,
    // Let the bucket policy control access, including on buckets with ACLs disabled.
    // Cache-friendly headers for calendar/media previews (stable URLs; keys are unique)
    CacheControl: S3_CACHE_CONTROL,
  };

  try {
    const command = new PutObjectCommand(params);
    await s3Client.send(command);
    // Construct a stable direct URL (prefer CDN domain when configured).
    return {
      url: buildPublicS3Url(key),
      size: buffer.byteLength,
      mimeType: s3ContentType,
    };
  } catch (error) {
    logError(error instanceof Error ? error : new Error(String(error)), {
      key,
      bucket: env.STORAGE_BUCKET,
      message: "S3 upload error",
    });
    throw error;
  }
};

async function* fileBytes(file: File): AsyncIterable<Uint8Array> {
  const reader = file.stream().getReader();
  try {
    let next = await reader.read();
    while (!next.done) {
      yield next.value;
      next = await reader.read();
    }
  } finally {
    reader.releaseLock();
  }
}

export function createUploadHandler(userId: string) {
  return async (file: FileUpload): Promise<string> => {
    const filename = file.name;
    try {
      const ext = filename.split(".").pop()?.toLowerCase() ?? "";
      const uniqueFilename = `${uuidv4()}.${ext}`;
      const key = `clients/${userId}/${uniqueFilename}`;

      const s3Client = createS3Client();

      const media = await uploadStreamToS3(
        fileBytes(file),
        key,
        s3Client,
        filename,
        file.type || undefined
      );
      await createMedia({ userId, ...media, provider: "S3" });
      return media.url;
    } catch (error) {
      logError(error instanceof Error ? error : new Error(String(error)), {
        userId,
        filename,
        message: "Upload handler error",
      });
      throw error;
    }
  };
}

// Upload a buffer directly to S3 (useful for processed files)
export async function uploadBufferToS3(
  buffer: Buffer,
  userId: string,
  filename?: string,
  customKey?: string,
  contentType?: string
): Promise<string> {
  // Generate filename if not provided
  let finalFilename: string;
  if (filename) {
    const ext = filename.split(".").pop()?.toLowerCase() ?? "jpg";
    finalFilename = `${Date.now()}-${Math.random().toString(36).substring(2)}.${ext}`;
  } else {
    finalFilename = `${Date.now()}-${Math.random().toString(36).substring(2)}.jpg`;
  }

  // Validate upload (MIME type and size)
  const validation = await validateUpload(buffer, finalFilename, contentType);
  if (!validation.valid) {
    throw new Error(validation.error ?? ERROR_UPLOAD_VALIDATION_FAILED);
  }

  // Use custom key or generate default one
  const key = customKey ?? `clients/${userId}/${finalFilename}`;

  try {
    const s3Client = createS3Client();

    // Get normalized content type
    const s3ContentType = getS3ContentType(validation.detectedMimeType!);

    const command = new PutObjectCommand({
      Bucket: env.STORAGE_BUCKET!,
      Key: key,
      Body: buffer,
      ContentType: s3ContentType,
      // Server-side encryption
      ServerSideEncryption: "AES256",
      // Cache-friendly headers for calendar/media previews (stable URLs; keys are unique)
      CacheControl: S3_CACHE_CONTROL,
    });

    await s3Client.send(command);

    // Return a stable direct URL (prefer CDN domain when configured).
    return buildPublicS3Url(key);
  } catch (error) {
    logError(error instanceof Error ? error : new Error(String(error)), {
      userId,
      filename: finalFilename,
      key,
      message: "S3 buffer upload error",
    });
    throw error;
  }
}

// Create S3 client with credentials
export function createS3Client() {
  return new S3Client({
    region: env.STORAGE_REGION!,
    credentials: {
      accessKeyId: env.STORAGE_ACCESS_KEY!,
      secretAccessKey: env.STORAGE_SECRET!,
    },
  });
}

// Specialized function for EditorJS image uploads
export async function uploadEditorJSImage(
  buffer: Buffer,
  userId: string,
  filename: string
): Promise<string> {
  try {
    // Validate upload (MIME type and size)
    const validation = await validateUpload(buffer, filename);
    if (!validation.valid) {
      throw new Error(validation.error ?? ERROR_UPLOAD_VALIDATION_FAILED);
    }

    // Generate a unique filename with timestamp and random string
    const ext = filename.split(".").pop()?.toLowerCase() ?? "jpg";
    const uniqueFilename = `editorjs-${Date.now()}-${Math.random().toString(36).substring(2, 8)}.${ext}`;
    const key = `clients/${userId}/editorjs/${uniqueFilename}`;

    const s3Client = createS3Client();

    // Get normalized content type
    const s3ContentType = getS3ContentType(validation.detectedMimeType!);

    const command = new PutObjectCommand({
      Bucket: env.STORAGE_BUCKET!,
      Key: key,
      Body: buffer,
      ContentType: s3ContentType,
      // Server-side encryption
      ServerSideEncryption: "AES256",
      // Add cache control for better performance
      CacheControl: S3_CACHE_CONTROL,
    });

    await s3Client.send(command);

    // Return a stable direct URL (prefer CDN domain when configured).
    return buildPublicS3Url(key);
  } catch (error) {
    logError(error instanceof Error ? error : new Error(String(error)), {
      userId,
      filename,
      message: "EditorJS S3 upload error",
    });
    throw new Error(
      `Failed to upload image: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
