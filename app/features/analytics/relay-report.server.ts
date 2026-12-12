import { z } from "zod";

import { canonicalRelayKey } from "~/infra/publishers/relay-target";

import { analyticsRange } from "./analytics-range.server";
import type { ContentPreview } from "./content-preview";
import { readContentPreviews } from "./content-preview.server";
import {
  readPublicRelayReportEvents,
  readRelayReportEvidence,
} from "./data/relay-report.server";
import {
  relayDisplayAddress,
  relayOutcomes,
  relayReportPageSize,
} from "./relay-report";
import { readEventRelaySightings } from "./relay-sightings.server";

const recordId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const eventId = z.string().regex(/^[a-f0-9]{64}$/);

async function checkRelaySighting(
  event: string,
  relay: string,
  recordedAt: Date
) {
  const sightings = await readEventRelaySightings(event);
  const relayKey = canonicalRelayKey(relay);
  const latest = sightings
    ?.filter(({ url }) => canonicalRelayKey(url) === relayKey)
    .reduce<string | null>(
      (mostRecent, row) =>
        mostRecent === null || Date.parse(row.at) > Date.parse(mostRecent)
          ? row.at
          : mostRecent,
      null
    );
  return {
    available: sightings !== null,
    seenAt: latest ?? null,
    beforeRecorded:
      typeof latest === "string" && Date.parse(latest) < +recordedAt,
    checkedAt: new Date().toISOString(),
  };
}

export async function loadRelayReport(
  userId: string,
  account: { pubkey: string; timezone: string | null },
  search: URLSearchParams,
  now: Date
) {
  const relay = recordId.safeParse(search.get("relay")).data;
  if (!relay) throw new Response("Relay report unavailable", { status: 404 });
  const range = analyticsRange(account.timezone, search, now);
  const outcome =
    z.enum(relayOutcomes).safeParse(search.get("relayOutcome")).data ?? null;
  const requestedPage = Number(search.get("relayPage"));
  const page =
    requestedPage > 0 &&
    Number.isSafeInteger(requestedPage) &&
    Number.isSafeInteger(requestedPage * relayReportPageSize)
      ? requestedPage
      : 1;
  const evidence = await readRelayReportEvidence({
    userId,
    relay,
    start: range.start,
    end: range.end,
    outcome,
    page,
  });
  if (!evidence)
    throw new Response("Relay report unavailable", { status: 404 });

  const { attempts, relayUrl, ...counts } = evidence;
  const ids = [...new Set(attempts.map(({ eventId }) => eventId))].filter(
    (id) => eventId.safeParse(id).success
  );
  const { indexed, tracked } = await readPublicRelayReportEvents(userId, ids);
  // An acknowledgement can come from an access-controlled relay. Require a
  // saved NostrMash index result before sending the event ID to NostrMash.
  const publicIds = new Set([
    ...indexed.map(({ nostrEventId }) => nostrEventId),
    ...tracked
      .filter((row) => row.firstIndexedAt || row.firstCanonicalSnapshotAt)
      .map(({ nostrEventId }) => nostrEventId),
  ]);
  const trackedIds = new Map(
    tracked.map((row) => [row.nostrEventId, row.kind])
  );
  const selected = recordId.safeParse(search.get("sightingAttempt")).data;
  const attempt = attempts.find(({ id }) => id === selected);
  const emptyPreviews: Record<string, ContentPreview> = {};
  const [previews, sighting] = await Promise.all([
    publicIds.size
      ? readContentPreviews(account.pubkey, [...publicIds])
      : emptyPreviews,
    attempt && publicIds.has(attempt.eventId)
      ? checkRelaySighting(attempt.eventId, relayUrl, attempt.createdAt)
      : null,
  ]);
  const items = attempts.map((row) => ({
    id: row.id,
    kind: trackedIds.get(row.eventId) ?? null,
    eventId: row.eventId,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    receivedAt: row.receivedAt?.toISOString() ?? null,
    canCheck: publicIds.has(row.eventId),
  }));
  return {
    relay,
    label: relayDisplayAddress(relayUrl),
    from: range.from,
    to: range.to,
    timezone: range.timezone,
    dateError: range.error,
    page,
    outcome,
    items,
    previews,
    sighting:
      sighting && attempt ? { ...sighting, attemptId: attempt.id } : null,
    ...counts,
  };
}

export type RelayReportView = Awaited<ReturnType<typeof loadRelayReport>>;
