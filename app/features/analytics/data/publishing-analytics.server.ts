import { buildComposeEditUrl } from "~/features/posts/composer/services/compose-route-contract";
import { prisma } from "~/lib/prisma.server";

import { relayDisplayAddress } from "../relay-report";

export function failedPublishingItemUrl(item: {
  id: string;
  kind: "post" | "article";
  dependencyMode?: string;
  parentScheduledActionId?: string | null;
}) {
  if (item.kind === "article")
    return buildComposeEditUrl(
      { mode: "edit_scheduled", scheduledActionId: item.id },
      { composeType: "article" }
    );
  return buildComposeEditUrl(
    item.dependencyMode === "attached"
      ? {
          mode: "edit_follow_up",
          followUpActionId: item.id,
          ...(item.parentScheduledActionId
            ? { parentActionId: item.parentScheduledActionId }
            : {}),
        }
      : { mode: "edit_scheduled", scheduledActionId: item.id }
  );
}

export async function readPublishingEvidence(
  userId: string,
  start: Date,
  end: Date
) {
  const range = { gte: start, lt: end };
  const scheduled = { userId, scheduledAtUtc: range };
  const published = {
    userId,
    currentState: "PUBLISHED" as const,
    publishedAt: range,
  };
  const failed = { ...scheduled, currentState: "FAILED" as const };
  const [short, long, notes, articles, relays, failedNotes, failedArticles] =
    await Promise.all([
      prisma.post.groupBy({
        by: ["currentState"],
        where: scheduled,
        _count: { _all: true },
      }),
      prisma.longFormPost.groupBy({
        by: ["currentState"],
        where: scheduled,
        _count: { _all: true },
      }),
      prisma.post.count({ where: published }),
      prisma.longFormPost.count({ where: published }),
      prisma.publishRelayAck.groupBy({
        by: ["relayUrl", "status"],
        where: { userId, createdAt: range },
        _count: { _all: true },
        _min: { id: true },
        orderBy: [{ relayUrl: "asc" }, { status: "asc" }],
      }),
      prisma.post.findMany({
        where: failed,
        orderBy: { scheduledAtUtc: "desc" },
        take: 25,
        select: {
          id: true,
          caption: true,
          scheduledAtUtc: true,
          dependencyMode: true,
          parentScheduledActionId: true,
        },
      }),
      prisma.longFormPost.findMany({
        where: failed,
        orderBy: { scheduledAtUtc: "desc" },
        take: 25,
        select: { id: true, title: true, scheduledAtUtc: true },
      }),
    ]);
  const scheduledByState = new Map<string, number>();
  for (const row of [...short, ...long]) {
    scheduledByState.set(
      row.currentState,
      (scheduledByState.get(row.currentState) ?? 0) + row._count._all
    );
  }
  const failures = [
    ...failedNotes.map((row) => ({
      id: row.id,
      kind: "post",
      name: row.caption,
      scheduledAt: row.scheduledAtUtc?.toISOString() ?? null,
      href: failedPublishingItemUrl({ ...row, kind: "post" }),
    })),
    ...failedArticles.map((row) => ({
      id: row.id,
      kind: "article",
      name: row.title,
      scheduledAt: row.scheduledAtUtc?.toISOString() ?? null,
      href: failedPublishingItemUrl({ id: row.id, kind: "article" }),
    })),
  ]
    .sort((a, b) => (b.scheduledAt ?? "").localeCompare(a.scheduledAt ?? ""))
    .slice(0, 25);
  return {
    scheduled: [...scheduledByState.values()].reduce(
      (total, count) => total + count,
      0
    ),
    failed: scheduledByState.get("FAILED") ?? 0,
    notes,
    articles,
    failures,
    relays: relays.flatMap((row) =>
      row._min.id
        ? [
            {
              relay: relayDisplayAddress(row.relayUrl),
              id: row._min.id,
              status: row.status,
              count: row._count._all,
            },
          ]
        : []
    ),
  };
}
