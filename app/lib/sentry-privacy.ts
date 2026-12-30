import type { ErrorEvent } from "@sentry/react-router";

/** Only application failures and code locations leave the process. */
export function privateSentryEvent(event: ErrorEvent): ErrorEvent {
  const values = event.exception?.values?.map((exception) => ({
    type: "ApplicationError",
    value: "SmartFlowSocial operation failed",
    stacktrace: {
      frames: exception.stacktrace?.frames?.flatMap((frame) => {
        const name = frame.filename?.split("/").pop();
        // Keep static JS/TS locations. Drop request URLs, query strings, and
        // all source context, function arguments, and frame variables.
        if (!name || !/^[a-zA-Z0-9_$.-]+\.[cm]?[jt]sx?$/.test(name)) return [];
        return [{ filename: name, lineno: frame.lineno, colno: frame.colno }];
      }),
    },
  }));
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    environment: event.environment,
    level: event.level,
    ...(values?.length
      ? { exception: { values } }
      : { message: "SmartFlowSocial diagnostic" }),
  };
}
