import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

import { logWarning } from "~/lib/error-logger.server";
import { prisma } from "~/lib/prisma.server";

import { weeklyWindow } from "../weekly-window.server";

import { protectCreatorHistorySources } from "./checkpoint-custody.server";
import { canSaveAnalyticsHistory } from "./history-lock.server";

export const opportunityId = z.uuid();

export function opportunityWindows(timezone: string | null, now: Date) {
  const window = weeklyWindow(timezone, now);
  const localWeek = Temporal.Instant.fromEpochMilliseconds(window.end * 1000)
    .toZonedDateTimeISO(window.timezone)
    .toPlainDate();
  const season = localWeek.subtract({ years: 1 });
  const start = season.subtract({ days: 7 });
  const end = season.add({ days: 21 });
  return {
    localWeek: localWeek.toString(),
    seasonStart: new Date(
      start.toZonedDateTime(window.timezone).epochMilliseconds
    ),
    seasonEnd: new Date(end.toZonedDateTime(window.timezone).epochMilliseconds),
  };
}

interface EligibleOpportunity {
  sourcePostId: string;
  sourceEventId: string;
  rule: string;
  evidence: {
    reposts: number;
    median: number;
    peers: number;
    seasonStart: string | null;
    seasonEnd: string | null;
  };
}

export async function registerOpportunities(
  userId: string,
  pubkey: string,
  localWeek: string,
  eligibleAt: Date,
  items: EligibleOpportunity[]
) {
  if (!items.length) return new Map<string, string>();
  try {
    return await prisma.$transaction(async (tx) => {
      if (!(await canSaveAnalyticsHistory(tx, userId, eligibleAt))) {
        return new Map<string, string>();
      }
      const scope = { userId, pubkey, localWeek };
      await tx.analyticsOpportunityObservation.createMany({
        data: items.map((item) => ({ ...scope, ...item, eligibleAt })),
        skipDuplicates: true,
      });
      const stored = await tx.analyticsOpportunityObservation.findMany({
        where: {
          ...scope,
          sourcePostId: { in: items.map((item) => item.sourcePostId) },
        },
        select: {
          id: true,
          sourcePostId: true,
          sourceEventId: true,
          rule: true,
        },
      });
      const matched = stored.filter((row) =>
        items.some(
          (item) =>
            item.sourcePostId === row.sourcePostId &&
            item.sourceEventId === row.sourceEventId &&
            item.rule === row.rule
        )
      );
      await protectCreatorHistorySources(
        tx,
        matched.map(({ sourceEventId }) => sourceEventId)
      );
      return new Map(matched.map((row) => [row.sourceEventId, row.id]));
    });
  } catch (error) {
    logWarning("Analytics opportunity observations could not be saved", {
      error: error instanceof Error ? error.name : "UnknownError",
    });
    return new Map<string, string>();
  }
}

export async function recordOpportunityInteraction(
  userId: string,
  pubkey: string,
  form: FormData,
  now: Date
) {
  const id = opportunityId.safeParse(form.get("opportunity")).data;
  const field =
    form.get("intent") === "opportunity-opened" ? "openedAt" : "viewedAt";
  if (!id) return false;
  const scope = { id, userId, pubkey, eligibleAt: { lte: now } };
  await prisma.$transaction(async (tx) => {
    await tx.analyticsOpportunityObservation.updateMany({
      where: { ...scope, [field]: null },
      data: { [field]: now },
    });
    if (field === "openedAt") {
      await tx.analyticsOpportunityObservation.updateMany({
        where: { ...scope, viewedAt: null },
        data: { viewedAt: now },
      });
    }
  });
  return true;
}
