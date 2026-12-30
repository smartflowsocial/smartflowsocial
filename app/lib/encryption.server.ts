import crypto from "crypto";

import { env } from "~/lib/env.server";
import { safeConsoleError } from "~/lib/secrets-sanitizer.server";

// Encryption version constants
const VERSION_GCM = 0x02; // Legacy wallet records
const WALLET_RECORD_PREFIX = "nwc3";
const WALLET_KEY_ID_LENGTH = 24;

// Algorithm and length constants
const ALGORITHM_GCM = "aes-256-gcm";
const IV_LENGTH_GCM = 12; // GCM uses 12-byte IV (96 bits)
const AUTH_TAG_LENGTH = 16; // GCM authentication tag
const SALT_LENGTH = 32;
const KEY_LENGTH = 32;
const VERSION_LENGTH = 1;

/**
 * Derive encryption key from SESSION_SECRET
 */
function deriveKey(salt: Buffer, sessionSecret = env.SESSION_SECRET): Buffer {
  if (!sessionSecret) {
    throw new Error(
      "SESSION_SECRET environment variable is required for encryption"
    );
  }

  return crypto.pbkdf2Sync(sessionSecret, salt, 100000, KEY_LENGTH, "sha512");
}

/**
 * Encrypt sensitive data using AES-256-GCM (authenticated encryption)
 * Format: [VERSION(1)] [SALT(32)] [IV(12)] [ENCRYPTED_DATA] [AUTH_TAG(16)]
 */
export function encrypt(text: string): string {
  try {
    const salt = crypto.randomBytes(SALT_LENGTH);
    const iv = crypto.randomBytes(IV_LENGTH_GCM);
    const key = deriveKey(salt);

    const cipher = crypto.createCipheriv(ALGORITHM_GCM, key, iv);

    let encrypted = cipher.update(text, "utf8");
    encrypted = Buffer.concat([encrypted, cipher.final()]);

    // Get authentication tag (required for GCM)
    const authTag = cipher.getAuthTag();

    // Combine: version + salt + iv + encrypted + authTag
    const combined = Buffer.concat([
      Buffer.from([VERSION_GCM]), // Version byte
      salt,
      iv,
      encrypted,
      authTag,
    ]);

    return combined.toString("base64");
  } catch (_error) {
    // Use safe logging to prevent sensitive data in logs

    safeConsoleError("Encryption failed");
    throw new Error("Failed to encrypt data");
  }
}

/**
 * Decrypt sensitive data (AES-256-GCM format only)
 * Format: [VERSION(1)] [SALT(32)] [IV(12)] [ENCRYPTED_DATA] [AUTH_TAG(16)]
 */
export function decrypt(encryptedData: string, userId?: string): string {
  if (encryptedData.startsWith(WALLET_RECORD_PREFIX + ".")) {
    return decryptWalletRecord(encryptedData, userId);
  }
  try {
    const combined = Buffer.from(encryptedData, "base64");

    const minLength =
      VERSION_LENGTH + SALT_LENGTH + IV_LENGTH_GCM + AUTH_TAG_LENGTH;
    if (combined.length < minLength || combined[0] !== VERSION_GCM) {
      throw new Error("Unsupported or invalid encryption format");
    }

    let offset = VERSION_LENGTH;
    const salt = combined.subarray(offset, offset + SALT_LENGTH);
    offset += SALT_LENGTH;
    const iv = combined.subarray(offset, offset + IV_LENGTH_GCM);
    offset += IV_LENGTH_GCM;
    const authTag = combined.subarray(combined.length - AUTH_TAG_LENGTH);
    const encrypted = combined.subarray(
      offset,
      combined.length - AUTH_TAG_LENGTH
    );

    const configuredLegacySecret = process.env["WALLET_LEGACY_SECRET"];
    const legacySecret =
      configuredLegacySecret === "" ? undefined : configuredLegacySecret;
    if (legacySecret === "disabled") throw new WalletCredentialUnavailable();
    const key = deriveKey(salt, legacySecret ?? env.SESSION_SECRET);
    const decipher = crypto.createDecipheriv(ALGORITHM_GCM, key, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encrypted);
    decrypted = Buffer.concat([decrypted, decipher.final()]);

    return decrypted.toString("utf8");
  } catch (_error) {
    // Use safe logging to prevent sensitive data in logs

    safeConsoleError("Decryption failed");
    throw new WalletCredentialUnavailable();
  }
}

export class WalletCredentialUnavailable extends Error {
  constructor() {
    super("Wallet credentials are temporarily unavailable");
    this.name = "WalletCredentialUnavailable";
  }
}

function walletKey(value: string | undefined) {
  if (!value || !/^[0-9a-f]{64}$/i.test(value)) {
    throw new WalletCredentialUnavailable();
  }
  const bytes = Buffer.from(value, "hex");
  const id = crypto
    .createHash("sha256")
    .update("smartflowsocial/nwc-key/v3\0")
    .update(bytes)
    .digest("hex")
    .slice(0, WALLET_KEY_ID_LENGTH);
  return { bytes, id };
}

function walletContext(userId: string, keyId: string): Buffer {
  return Buffer.from(
    JSON.stringify(["smartflowsocial", WALLET_RECORD_PREFIX, keyId, userId])
  );
}

export function activeWalletKeyId(): string {
  return walletKey(process.env["WALLET_ENCRYPTION_KEY"]).id;
}

/** One purpose-specific installation key. The row owner is authenticated as AAD. */
export function encryptWallet(text: string, userId: string): string {
  const { bytes, id } = walletKey(process.env["WALLET_ENCRYPTION_KEY"]);
  const iv = crypto.randomBytes(IV_LENGTH_GCM);
  const cipher = crypto.createCipheriv(ALGORITHM_GCM, bytes, iv);
  cipher.setAAD(walletContext(userId, id));
  const encrypted = Buffer.concat([
    iv,
    cipher.update(text, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return [WALLET_RECORD_PREFIX, id, encrypted.toString("base64url")].join(".");
}

function decryptWalletRecord(record: string, userId?: string): string {
  try {
    const [, id, payload, ...rest] = record.split(".");
    if (!userId || !id || !payload || rest.length)
      throw new WalletCredentialUnavailable();
    const current = walletKey(process.env["WALLET_ENCRYPTION_KEY"]);
    const selected =
      id === current.id
        ? current
        : walletKey(process.env["WALLET_ENCRYPTION_PREVIOUS_KEY"]);
    if (selected.id !== id) throw new WalletCredentialUnavailable();
    const combined = Buffer.from(payload, "base64url");
    if (
      combined.length <= IV_LENGTH_GCM + AUTH_TAG_LENGTH ||
      combined.toString("base64url") !== payload
    )
      throw new WalletCredentialUnavailable();
    const decipher = crypto.createDecipheriv(
      ALGORITHM_GCM,
      selected.bytes,
      combined.subarray(0, IV_LENGTH_GCM)
    );
    decipher.setAAD(walletContext(userId, id));
    decipher.setAuthTag(combined.subarray(-AUTH_TAG_LENGTH));
    return Buffer.concat([
      decipher.update(combined.subarray(IV_LENGTH_GCM, -AUTH_TAG_LENGTH)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new WalletCredentialUnavailable();
  }
}

export function isCurrentWalletRecord(record: string, keyId: string): boolean {
  return record.startsWith(WALLET_RECORD_PREFIX + "." + keyId + ".");
}

/**
 * Validate NWC connection string format
 */
export function validateNWCString(nwcString: string): boolean {
  try {
    // Basic validation for NWC format
    return (
      nwcString.startsWith("nostr+walletconnect://") && nwcString.length > 30
    );
  } catch {
    return false;
  }
}

/**
 * Mask NWC string for display (show only first and last few characters)
 */
export function maskNWCString(nwcString: string): string {
  if (!nwcString || nwcString.length < 10) {
    return "***";
  }

  const prefix = nwcString.substring(0, 25); // nostr+walletconnect://
  const visible = nwcString.substring(25, 29); // First few chars after protocol
  const masked = "...";
  const suffix = nwcString.substring(nwcString.length - 4); // Last 4 chars

  return `${prefix}${visible}${masked}${suffix}`;
}
