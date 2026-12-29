import { Gauge } from "prom-client";

import { restorePublicationOutboxWork } from "~/infra/outbox/outbox.server";
import { logWarning } from "~/lib/error-logger.server";
import { prisma } from "~/lib/prisma.server";

import { probeCustodyRuntime } from "../../../../scripts/custody-runtime.mjs";

const custody = new Gauge({
  name: "nostrmash_custody_runtime",
  help: "Runtime outcome of the optional custody probe by configured role and state",
  labelNames: ["role", "state"],
});
const backlog = new Gauge({
  name: "nostr_publication_outbox_pending",
  help: "Unfinished publication recovery and retention records by event type",
  labelNames: ["type"],
});
const oldest = new Gauge({
  name: "nostr_publication_outbox_oldest_seconds",
  help: "Age of oldest unfinished publication recovery or retention record",
  labelNames: ["type"],
});
const unfinalized = new Gauge({
  name: "nostr_publication_accepted_unfinalized",
  help: "Delivery attempts with a durable relay acceptance and no matching published record after 2 minutes",
});

interface BacklogRow {
  type: string;
  pending: number;
  age: number;
  accepted: number;
}

async function collectPublicationHealth() {
  try {
    await restorePublicationOutboxWork();
  } catch {
    logWarning(
      "Failed to restore publication work deferred by an older worker"
    );
  }
  const results = await Promise.allSettled([
    probeCustodyRuntime(),
    prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout='2000ms'`;
        return tx.$queryRaw<BacklogRow[]>`
        SELECT o."eventType" AS type, count(*)::int AS pending,
               extract(epoch FROM (now() - min(o."createdAt")))::int AS age,
               count(*) FILTER (
                 WHERE o."eventType"='FINALIZE_NOSTR_PUBLICATION'
                   AND o."createdAt"<now()-interval '2 minutes'
                   AND EXISTS (SELECT 1 FROM "PublishRelayAck" a WHERE
                     a."publishAttemptId"=o.payload->>'attemptId' AND a."eventId"=o.payload->>'eventId'
                     AND a."userId"=o.payload->>'userId' AND a.status='ACCEPTED')
                   AND NOT EXISTS (SELECT 1 FROM "Post" p WHERE
                     p.id=o."aggregateId" AND p."publishAttemptId"=o.payload->>'attemptId' AND p."currentState"='PUBLISHED')
                   AND NOT EXISTS (SELECT 1 FROM "LongFormPost" p WHERE
                     p.id=o."aggregateId" AND p."publishAttemptId"=o.payload->>'attemptId' AND p."currentState"='PUBLISHED')
               )::int AS accepted
        FROM "OutboxEvent" o
        WHERE o."processedAt" IS NULL AND o."eventType" IN ('FINALIZE_NOSTR_PUBLICATION','NOSTRMASH_POST_RETENTION')
        GROUP BY o."eventType"
      `;
      },
      { maxWait: 1000, timeout: 3500 }
    ),
  ]);
  const [connectivity, counts] = results;
  if (connectivity.status === "fulfilled") {
    for (const { role, status } of connectivity.value) {
      for (const state of [
        "disabled",
        "healthy",
        "configuration_error",
        "unavailable",
      ]) {
        custody.set({ role, state }, status === state ? 1 : 0);
      }
    }
  }
  if (counts.status === "fulfilled") {
    for (const type of [
      "FINALIZE_NOSTR_PUBLICATION",
      "NOSTRMASH_POST_RETENTION",
    ]) {
      const row = counts.value.find((count) => count.type === type);
      backlog.set({ type }, row?.pending ?? 0);
      oldest.set({ type }, row?.age ?? 0);
    }
    unfinalized.set(counts.value.reduce((sum, row) => sum + row.accepted, 0));
  } else {
    logWarning("Failed to collect publication integrity metrics");
  }
}

export function startPublicationHealthMetrics() {
  void collectPublicationHealth();
  return setInterval(() => {
    void collectPublicationHealth();
  }, 60_000).unref();
}
