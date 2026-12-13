import { z } from "zod";

import { prisma } from "~/lib/prisma.server";

import { lockAnalyticsHistory } from "./history-lock.server";

const request = z.object({
  event: z.string().regex(/^[0-9a-f]{64}$/),
  action: z.enum([
    "snooze-opportunity",
    "dismiss-opportunity",
    "restore-opportunity",
  ]),
  version: z.iso.datetime({ offset: true }).nullable(),
});

export async function changeOpportunityPreference(
  userId: string,
  pubkey: string,
  form: FormData,
  now: Date
) {
  const parsed = request.safeParse({
    event: form.get("event"),
    action: form.get("intent"),
    version: form.get("version"),
  }).data;
  if (!parsed) return null;
  return prisma.$transaction(async (tx) => {
    if (!(await lockAnalyticsHistory(tx, userId))) return null;
    const [work] = await tx.$queryRaw<Array<{ sourcePostId: string }>>`
      SELECT coalesce(reuse."originalId",p.id) AS "sourcePostId"
      FROM "Post" p
      JOIN "AnalyticsContentCheckpoint" point
        ON point."userId"=p."userId" AND point."eventId"=p."nostrEventId"
        AND point.pubkey=${pubkey} AND point.hours=24
      LEFT JOIN "PostReuse" reuse ON reuse."copyId"=p.id
      WHERE p."userId"=${userId} AND p."nostrEventId"=${parsed.event}
        AND p."currentState"='PUBLISHED' ORDER BY p.id LIMIT 1
    `;
    if (!work) return null;
    const key = { userId, pubkey, sourcePostId: work.sourcePostId };
    if (parsed.action === "restore-opportunity") {
      if (!parsed.version) return null;
      const restored = await tx.analyticsOpportunityPreference.deleteMany({
        where: { ...key, changedAt: new Date(parsed.version) },
      });
      return restored.count
        ? { status: "restored" as const, undo: null }
        : null;
    }
    const existing = await tx.analyticsOpportunityPreference.findUnique({
      where: { userId_pubkey_sourcePostId: key },
      select: { hiddenUntil: true },
    });
    if (existing && (!existing.hiddenUntil || existing.hiddenUntil > now)) {
      return null;
    }
    const snoozed = parsed.action === "snooze-opportunity";
    const hiddenUntil = snoozed ? new Date(+now + 7 * 86_400_000) : null;
    await tx.analyticsOpportunityPreference.upsert({
      where: { userId_pubkey_sourcePostId: key },
      create: { ...key, hiddenUntil, changedAt: now },
      update: { hiddenUntil, changedAt: now },
    });
    return {
      status: snoozed ? ("snoozed" as const) : ("dismissed" as const),
      undo: { event: parsed.event, version: now.toISOString() },
    };
  });
}

export type OpportunityPreference = Awaited<
  ReturnType<typeof changeOpportunityPreference>
>;
