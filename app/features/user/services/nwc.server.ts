import {
  decrypt,
  encryptWallet,
  WalletCredentialUnavailable,
  validateNWCString,
} from "~/lib/encryption.server";

import type { User } from "../data/user-prisma-types.server";
import {
  clearUserNwc as clearUserNwcRow,
  findUserEncryptedNwc,
  findUserNwcFields,
  touchUserNwcLastUsed as touchUserNwcLastUsedRow,
  updateUserNwc as updateUserNwcRow,
  updateUserNwcEnabled as updateUserNwcEnabledRow,
} from "../repositories/nwc-data.server";

/**
 * Updates user's NWC (Nostr Wallet Connect) connection string
 * Validates and encrypts the NWC string before storing
 */
export async function updateUserNWC(
  userId: string,
  nwcString: string,
  enabled = true
): Promise<User> {
  if (!validateNWCString(nwcString)) {
    throw new Error("Invalid NWC connection string format");
  }
  const encryptedNwc = encryptWallet(nwcString, userId);
  const now = new Date();
  return updateUserNwcRow(userId, {
    encryptedNwc,
    nwcEnabled: enabled,
    nwcLastUsed: now,
  });
}

/**
 * Updates whether NWC is enabled for a user
 */
export async function updateUserNWCEnabled(
  userId: string,
  enabled: boolean
): Promise<User> {
  return updateUserNwcEnabledRow(
    userId,
    enabled,
    enabled ? new Date() : undefined
  );
}

/**
 * Clears user's NWC connection string
 */
export function clearUserNWC(userId: string): Promise<User> {
  return clearUserNwcRow(userId);
}

/**
 * Gets wallet configuration status, a display label and last use.
 * Returns masked string for display purposes
 */
export async function getUserNWC(userId: string): Promise<{
  enabled: boolean;
  maskedString?: string;
  lastUsed?: Date | null;
}> {
  const user = await findUserNwcFields(userId);
  if (!user) return { enabled: false };

  return {
    enabled: user.nwcEnabled,
    maskedString: user.configured ? "Connected wallet" : undefined,
    lastUsed: user.nwcLastUsed,
  };
}

/** Read the current grant at the financial operation boundary. */
export async function getDecryptedUserNWC(
  userId: string
): Promise<string | null> {
  const user = await findUserEncryptedNwc(userId);
  if (!user?.encryptedNwc || !user.nwcEnabled) return null;
  const connection = decrypt(user.encryptedNwc, userId);
  if (!validateNWCString(connection)) throw new WalletCredentialUnavailable();
  return connection;
}

/** Configuration check. Actual availability is determined before a payment. */
export async function hasConfiguredNwc(userId: string): Promise<boolean> {
  const user = await findUserNwcFields(userId);
  return Boolean(user?.configured && user.nwcEnabled);
}

/** Record that the user's NWC wallet was used (e.g. after a successful zap). */
export async function touchUserNwcLastUsed(userId: string): Promise<void> {
  await touchUserNwcLastUsedRow(userId);
}
