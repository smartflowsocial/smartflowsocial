import { randomBytes } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  activeWalletKeyId,
  decrypt,
  encrypt,
  encryptWallet,
  isCurrentWalletRecord,
  WalletCredentialUnavailable,
} from "~/lib/encryption.server";

const uri = "nostr+walletconnect://synthetic-without-real-authority";

afterEach(() => vi.unstubAllEnvs());

describe("wallet encryption cutover", () => {
  it("reads legacy and new records during rotation and preserves new records when the legacy reader is disabled", () => {
    const legacy = encrypt(uri);
    const first = randomBytes(32).toString("hex");
    vi.stubEnv("WALLET_ENCRYPTION_KEY", first);
    const v3 = encryptWallet(decrypt(legacy, "account"), "account");
    expect(v3).not.toContain(uri);
    expect(isCurrentWalletRecord(v3, activeWalletKeyId())).toBe(true);
    expect(decrypt(v3, "account")).toBe(uri);

    vi.stubEnv("WALLET_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("WALLET_ENCRYPTION_PREVIOUS_KEY", first);
    expect(isCurrentWalletRecord(v3, activeWalletKeyId())).toBe(false);
    const migrated = encryptWallet(decrypt(v3, "account"), "account");
    vi.stubEnv("WALLET_ENCRYPTION_PREVIOUS_KEY", "");
    vi.stubEnv("WALLET_LEGACY_SECRET", "disabled");
    expect(decrypt(migrated, "account")).toBe(uri);
    expect(() => decrypt(legacy, "account")).toThrow(
      WalletCredentialUnavailable
    );
    expect(() => decrypt(v3, "account")).toThrow(WalletCredentialUnavailable);
  });

  it("binds ciphertext to its user and rejects altered authentication data", () => {
    vi.stubEnv("WALLET_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    const record = encryptWallet(uri, "account");
    expect(encryptWallet(uri, "account")).not.toBe(record);
    expect(() => decrypt(record, "other-account")).toThrow(
      WalletCredentialUnavailable
    );
    const [format, id, body] = record.split(".") as [string, string, string];
    const altered = Buffer.from(body, "base64url");
    altered[12] = (altered[12] ?? 0) ^ 1;
    expect(() =>
      decrypt([format, id, altered.toString("base64url")].join("."), "account")
    ).toThrow(WalletCredentialUnavailable);
  });
});
