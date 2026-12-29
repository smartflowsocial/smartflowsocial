import { afterEach, describe, expect, it, vi } from "vitest";

import {
  handleExistingReconnectFailure,
  type HandleExistingReconnectFailureOptions,
} from "~/features/auth/reconnect/reconnect-existing-failure.client";

function reconnectFailure(
  overrides: Partial<HandleExistingReconnectFailureOptions> = {}
) {
  return {
    error: new Error("WebSocket closed"),
    runId: 1,
    trigger: "initial",
    getCurrentRunId: () => 1,
    getClosedByExternalReconnect: () => false,
    getWasHiddenDuringExistingReconnect: () => false,
    getForegroundResumeAttemptFailed: () => false,
    setState: vi.fn(),
    setError: vi.fn(),
    setExistingReconnectAttempt: vi.fn(),
    setForegroundResumeAttemptFailed: vi.fn(),
    debugTrace: vi.fn(),
    ...overrides,
  } satisfies HandleExistingReconnectFailureOptions;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("existing signer reconnect failures", () => {
  it.each([
    { getCurrentRunId: () => 2 },
    { getClosedByExternalReconnect: () => true },
  ])("ignores a failure from an inactive reconnect attempt", (overrides) => {
    const options = reconnectFailure(overrides);
    handleExistingReconnectFailure(options);
    expect(options.setState).not.toHaveBeenCalled();
    expect(options.setError).not.toHaveBeenCalled();
  });

  it("allows foreground recovery after a network interruption during app switching", () => {
    const options = reconnectFailure({
      getWasHiddenDuringExistingReconnect: () => true,
    });
    handleExistingReconnectFailure(options);
    expect(options.setState).toHaveBeenCalledWith("idle");
    expect(options.setExistingReconnectAttempt).toHaveBeenCalledWith(0);
    expect(options.setError).toHaveBeenCalledWith(null);
  });

  it("offers manual recovery after a foreground retry fails without fetching a saved pairing", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const options = reconnectFailure({
      trigger: "foreground_resume",
      error: new Error("Signer authorization expired"),
    });

    handleExistingReconnectFailure(options);

    expect(options.setForegroundResumeAttemptFailed).toHaveBeenCalledWith(true);
    expect(options.setState).toHaveBeenCalledWith("idle");
    expect(options.setExistingReconnectAttempt).toHaveBeenCalledWith(0);
    expect(options.setError).toHaveBeenCalledWith(
      expect.stringContaining("pair a new connection")
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});
