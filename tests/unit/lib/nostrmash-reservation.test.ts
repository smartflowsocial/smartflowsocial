import { afterEach, expect, it, vi } from "vitest";

import { reserveWithLockRetry } from "../../../app/lib/nostrmash-reservation.server";

const lock = { code: "55P03" };
afterEach(() => {
  vi.restoreAllMocks();
});
it("repeats only the exact remote hold on a lock refusal", async () => {
  const reserve = vi.fn().mockRejectedValueOnce(lock).mockResolvedValue("held");
  await expect(reserveWithLockRetry(reserve)).resolves.toBe("held");
  expect(reserve).toHaveBeenCalledTimes(2);
});
it("never retries an uncertain response", async () => {
  for (const error of [
    null,
    "disconnect",
    new Error("lost"),
    { code: "57014" },
  ]) {
    const reserve = vi.fn().mockRejectedValue(error);
    await expect(reserveWithLockRetry(reserve)).rejects.toBe(error);
    expect(reserve).toHaveBeenCalledTimes(1);
  }
});
it("bounds persistent contention by elapsed time and attempts", async () => {
  const reserve = vi.fn().mockRejectedValue(lock);
  await expect(reserveWithLockRetry(reserve)).rejects.toBe(lock);
  expect(reserve).toHaveBeenCalledTimes(4);
  vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(750);
  await expect(reserveWithLockRetry(reserve)).rejects.toBe(lock);
  expect(reserve).toHaveBeenCalledTimes(5);
});
