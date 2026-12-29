/**
 * Handle "existing reconnect failed": defer for foreground retry or show manual recovery.
 * No React; receives all side effects via callbacks.
 */

import {
  isConnectionLifecycleErrorMessage,
  isExistingReconnectRunStale,
  shouldDeferExistingReconnectTerminalError,
  type ExistingReconnectTrigger,
} from "../reconnect-lifecycle.client";
import type { ReconnectState } from "../reconnect-state.client";

export interface HandleExistingReconnectFailureOptions {
  error: unknown;
  runId: number;
  trigger: ExistingReconnectTrigger;
  getCurrentRunId: () => number;
  getClosedByExternalReconnect: () => boolean;
  getWasHiddenDuringExistingReconnect: () => boolean;
  getForegroundResumeAttemptFailed: () => boolean;
  setState: (s: ReconnectState) => void;
  setError: (e: string | null) => void;
  setExistingReconnectAttempt: (n: number) => void;
  setForegroundResumeAttemptFailed: (v: boolean) => void;
  debugTrace: (msg: string, details?: Record<string, unknown>) => void;
}

export function handleExistingReconnectFailure(
  options: HandleExistingReconnectFailureOptions
): void {
  const {
    error,
    runId,
    trigger,
    getCurrentRunId,
    getClosedByExternalReconnect,
    getWasHiddenDuringExistingReconnect,
    getForegroundResumeAttemptFailed,
    setState,
    setError,
    setExistingReconnectAttempt,
    setForegroundResumeAttemptFailed,
    debugTrace,
  } = options;

  if (
    isExistingReconnectRunStale({
      currentRunId: getCurrentRunId(),
      runId,
    })
  ) {
    return;
  }
  if (getClosedByExternalReconnect()) {
    debugTrace(
      "Skipping failure handling: dialog already closed by external reconnect"
    );
    return;
  }

  const errorMessage = error instanceof Error ? error.message : String(error);
  const lifecycleError = isConnectionLifecycleErrorMessage(errorMessage);

  if (
    shouldDeferExistingReconnectTerminalError({
      lifecycleError,
      wasHiddenDuringExistingReconnect: getWasHiddenDuringExistingReconnect(),
      trigger,
      foregroundResumeAttemptFailed: getForegroundResumeAttemptFailed(),
    })
  ) {
    debugTrace(
      "Existing-connection reconnect failed during app-switch window; deferring terminal error",
      { trigger, error: errorMessage }
    );
    setState("idle");
    setExistingReconnectAttempt(0);
    setError(null);
    return;
  }

  if (trigger === "foreground_resume") {
    setForegroundResumeAttemptFailed(true);
  }

  setState("idle");
  setExistingReconnectAttempt(0);
  setError(
    "Could not reconnect with existing connection. If the connection is still in your signer app, switch to it, reactivate the connection, then return here to retry. You can also pair a new connection below."
  );
}
