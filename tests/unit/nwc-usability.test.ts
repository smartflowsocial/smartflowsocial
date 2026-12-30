import { afterEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  findUserEncryptedNwc: vi.fn(),
  findUserNwcFields: vi.fn(),
  updateUserNwc: vi.fn(),
  updateUserNwcEnabled: vi.fn(),
  clearUserNwc: vi.fn(),
  touchUserNwcLastUsed: vi.fn(),
}));
vi.mock("~/features/user/repositories/nwc-data.server", () => repo);

import {
  getDecryptedUserNWC,
  getUserNWC,
  hasConfiguredNwc,
  updateUserNWC,
} from "~/features/user/services/nwc.server";
import { WalletCredentialUnavailable } from "~/lib/encryption.server";

afterEach(() => vi.unstubAllEnvs());

describe("stored wallet access", () => {
  it("can render configured state with no usable encryption key", async () => {
    vi.stubEnv("WALLET_ENCRYPTION_KEY", "invalid");
    repo.findUserNwcFields.mockResolvedValue({
      configured: true,
      nwcEnabled: true,
    });
    await expect(hasConfiguredNwc("u1")).resolves.toBe(true);
    await expect(getUserNWC("u1")).resolves.toMatchObject({
      enabled: true,
      maskedString: "Connected wallet",
    });
    expect(repo.findUserEncryptedNwc).not.toHaveBeenCalled();
  });

  it("distinguishes a disconnected wallet from an unreadable saved connection", async () => {
    repo.findUserEncryptedNwc
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        nwcEnabled: true,
        encryptedNwc: "corrupt",
      });
    await expect(getDecryptedUserNWC("u1")).resolves.toBeNull();
    await expect(getDecryptedUserNWC("u1")).rejects.toBeInstanceOf(
      WalletCredentialUnavailable
    );
  });

  it("does not save or fall back to the session key when the active wallet key is absent", async () => {
    vi.stubEnv("WALLET_ENCRYPTION_KEY", "");
    await expect(
      updateUserNWC("u1", "nostr+walletconnect://fake-wallet-fixture")
    ).rejects.toBeInstanceOf(WalletCredentialUnavailable);
    expect(repo.updateUserNwc).not.toHaveBeenCalled();
  });
});
