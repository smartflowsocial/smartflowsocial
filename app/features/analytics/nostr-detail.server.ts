import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

const eventId = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.int().nonnegative();
const threadSummary = z.object({
  root_event_id: eventId,
  reply_count: count,
  participant_count: count.min(1),
  max_depth: count,
  last_activity_at: count.max(253402300799),
});

const zapGoal = z.object({
  event_id: eventId,
  author: eventId,
  amount_msats: count.positive(),
  raised_sats: count,
});

export async function readAnalyticsThread(root: string) {
  if (!eventId.safeParse(root).success) return null;
  const result = await nostrmashRequest(`/api/v1/threads/${root}/summary`, {
    timeoutMs: 1800,
  });
  const summary = threadSummary.safeParse(
    result?.status === 200 ? result.body : null
  ).data;
  if (
    summary?.root_event_id !== root ||
    summary.max_depth > summary.reply_count ||
    summary.participant_count > summary.reply_count + 1
  )
    return null;
  return summary;
}

export async function readAnalyticsZapGoal(id: string, author: string) {
  if (!eventId.safeParse(id).success) return null;
  const result = await nostrmashRequest(`/api/v1/events/${id}/goal`, {
    timeoutMs: 1800,
  });
  const goal = zapGoal.safeParse(
    result?.status === 200 ? result.body : null
  ).data;
  return goal?.event_id === id && goal.author === author ? goal : null;
}
