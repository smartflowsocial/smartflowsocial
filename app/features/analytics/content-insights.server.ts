import { nip19 } from "nostr-tools";
import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";
import { persistShortDraft } from "~/features/posts/composer/services/newpost-action/autosave-draft.server";
import { RecyclePostUseCase } from "~/features/posts/publishing/use-cases/recycle-post.use-case.server";

import {
  getTrackedContent,
  linkAnalyticsDraft,
  listContentAcks,
} from "./data/content-catalog.server";
import { isPostAgeCheckpoint } from "./post-age";

const eventId = z.string().regex(/^[0-9a-f]{64}$/);
const reactionCounts = z.object({
  event_id: eventId,
  reaction_count: z.int().nonnegative(),
  reaction_breakdown: z
    .array(
      z.object({
        content: z.string().min(1).max(64),
        count: z.int().positive(),
      })
    )
    .max(20)
    .default([]),
});

export async function readContentReactionBreakdown(
  event: string,
  recordedZero: boolean
) {
  const response = await nostrmashRequest(
    `/api/v1/events/${encodeURIComponent(event)}/counts`,
    { timeoutMs: 1200 }
  );
  if (response?.status !== 200) return null;
  const data = reactionCounts.safeParse(response.body).data;
  if (!data || data.event_id !== event) return null;

  const { reaction_count: total, reaction_breakdown: rows } = data;
  // Counts may return zero for unknown events and omit empty breakdowns.
  if (rows.length === 0 && !(total === 0 && recordedZero)) return null;
  const included = rows.reduce((sum, row) => sum + row.count, 0);
  if (
    included > total ||
    new Set(rows.map(({ content }) => content)).size !== rows.length
  )
    return null;

  return {
    total,
    included,
    rows: rows.toSorted((a, b) => b.count - a.count),
    checkedAt: new Date().toISOString(),
  };
}

const seenOn = z.object({
  event_id: eventId,
  seen_on: z
    .array(
      z.object({
        relay_url: z.string(),
        seen_at: z.iso.datetime({ offset: true }),
      })
    )
    .max(500),
});

export async function readContentDistribution(userId: string, event: string) {
  const [acks, response] = await Promise.all([
    listContentAcks(userId, event),
    nostrmashRequest(`/api/v1/events/${event}/seen-on`, { timeoutMs: 1800 }),
  ]);
  const parsed = seenOn.safeParse(
    response?.status === 200 ? response.body : null
  );
  const recentAttempts = [
    ...new Map(
      acks
        .slice()
        .reverse()
        .map((ack) => [ack.relayUrl, ack])
    ).values(),
  ];
  return {
    sends: recentAttempts.map((ack) => ({
      url: ack.relayUrl,
      status: ack.status,
      at: ack.receivedAt?.toISOString() ?? ack.createdAt.toISOString(),
    })),
    sightings:
      parsed.success && parsed.data.event_id === event
        ? parsed.data.seen_on.map((row) => ({
            url: row.relay_url,
            at: row.seen_at,
          }))
        : null,
  };
}

const editGoal = z.object({
  event: eventId,
  hours: z.enum(["1", "24", "168"]),
  metric: z.enum(["replies", "reactions", "reposts", "zaps", "sats"]),
});

export async function createAnalyticsFollowUp(userId: string, form: FormData) {
  const request = editGoal.safeParse({
    event: form.get("event"),
    hours: form.get("hours") ?? "24",
    metric: form.get("metric") ?? "replies",
  });
  if (!request.success) return null;
  const { event, hours, metric } = request.data;
  const source = await getTrackedContent(userId, event);
  if (!source) return null;
  let draftId: string;
  if (form.get("intent") === "analytics-recycle") {
    if (!source.postId || !source.post?.isRecyclable) return null;
    ({ newPostId: draftId } = await new RecyclePostUseCase().execute({
      userId,
      originalPostId: source.postId,
    }));
  } else {
    const draft = new FormData();
    draft.set("content", `nostr:${nip19.neventEncode({ id: event })}`);
    draft.set("includeHashtagsInNoteBody", "false");
    ({ draftId } = await persistShortDraft(userId, draft));
  }
  await linkAnalyticsDraft(userId, draftId, event, Number(hours), metric);
  return { draftId };
}

const recycleRows = z.object({
  items: z
    .array(
      z.object({
        event_id: eventId,
        content: z.string(),
        created_at: z.int().positive(),
        performance_percentile: z.number(),
        reply_count: z.int().nonnegative(),
        zap_msats: z.int().nonnegative(),
      })
    )
    .max(50),
});

export async function loadContentIdeas(pubkey: string) {
  const response = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/recycle-candidates?window=30d&min_age=7d&limit=8`,
    { timeoutMs: 1800 }
  );
  if (response?.status !== 200) return null;
  const result = recycleRows.safeParse(response.body);
  return result.success
    ? result.data.items.map((note) => ({
        ...note,
        content: note.content.slice(0, 280),
      }))
    : null;
}

const milestoneResponse = z.object({
  pubkey: eventId,
  selected: z.union([eventId, z.literal("")]),
  items: z
    .array(
      z.object({
        id: eventId,
        created_at: z.int().positive(),
        format: z.enum(["text", "image", "link", "video"]),
        hours: z.union([z.literal(1), z.literal(24), z.literal(168)]),
        covered: z.boolean(),
        captured_at: z.iso.datetime({ offset: true }),
        replies: z.int().nonnegative(),
        reactions: z.int().nonnegative(),
        reposts: z.int().nonnegative(),
        zaps: z.int().nonnegative(),
        sats: z.int().nonnegative(),
      })
    )
    .max(303),
});

export async function readContentMilestones(pubkey: string, selected = "") {
  const response = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/milestones?event=${selected}`,
    { timeoutMs: 2000 }
  );
  const parsed = milestoneResponse.safeParse(
    response?.status === 200 ? response.body : null
  );
  return parsed.success &&
    parsed.data.pubkey === pubkey &&
    parsed.data.selected === selected
    ? parsed.data.items
    : [];
}

const agePoint = z.object({
  hour: z.int().refine(isPostAgeCheckpoint),
  covered: z.boolean(),
  replies: z.int().nonnegative(),
  reactions: z.int().nonnegative(),
  reposts: z.int().nonnegative(),
  zaps: z.int().nonnegative(),
  sats: z.int().nonnegative(),
});

const ageSeries = z.object({
  id: eventId,
  created_at: z.int().positive(),
  format: z.enum(["text", "image", "link", "video"]),
  captured_at: z.iso.datetime({ offset: true }).nullable(),
  points: z
    .array(agePoint)
    .max(76)
    .refine((points) =>
      points.every(
        (point, index) =>
          index === 0 || point.hour > (points[index - 1]?.hour ?? 0)
      )
    ),
});

export async function readContentPostAge(pubkey: string, selected: string) {
  const response = await nostrmashRequest(
    `/api/v1/authors/${pubkey}/analytics/post-age?event=${selected}`,
    { timeoutMs: 2000 }
  );
  const parsed = z
    .object({
      pubkey: eventId,
      series: ageSeries,
      peers: z.array(ageSeries).max(24),
    })
    .safeParse(response?.status === 200 ? response.body : null);
  if (
    !parsed.success ||
    parsed.data.pubkey !== pubkey ||
    parsed.data.series.id !== selected
  )
    return null;
  const { series, peers } = parsed.data;
  return {
    series,
    peers: [
      ...new Map(
        peers
          .filter(
            (peer) =>
              peer.id !== series.id &&
              peer.format === series.format &&
              peer.created_at < series.created_at &&
              peer.created_at >= series.created_at - 90 * 86_400
          )
          .map((peer) => [peer.id, peer])
      ).values(),
    ],
  };
}
