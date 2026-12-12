export const relayOutcomes = [
  "ACCEPTED",
  "FAILED",
  "TIMEOUT",
  "PENDING",
] as const;
export type RelayOutcome = (typeof relayOutcomes)[number];
export const relayOutcomeNames: Record<RelayOutcome, string> = {
  ACCEPTED: "Accepted",
  FAILED: "Failed",
  TIMEOUT: "Timed out",
  PENDING: "No response recorded",
};
export const relayReportPageSize = 12;

export function relayReportUrl(args: {
  from: string;
  to: string;
  relay: string;
  outcome?: RelayOutcome | null;
  page?: number;
  attempt?: string;
}) {
  const search = new URLSearchParams({
    view: "relay-report",
    from: args.from,
    to: args.to,
    relay: args.relay,
  });
  if (args.outcome) search.set("relayOutcome", args.outcome);
  if (args.page && args.page > 1) search.set("relayPage", String(args.page));
  if (args.attempt) search.set("sightingAttempt", args.attempt);
  return `/dashboard/analytics?${search}`;
}

export function relayDisplayAddress(value: string) {
  const address = value.trim();
  try {
    const url = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `wss://${address}`
    );
    if (url.protocol === "wss:" || url.protocol === "ws:")
      return `${url.protocol}//${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    // Older records may contain a relay address that no longer parses.
  }
  return "Relay address unavailable";
}
