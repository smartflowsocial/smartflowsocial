import { z } from "zod";

import { nostrmashRequest } from "~/features/nostrmash/api.server";

const eventId = z.string().regex(/^[0-9a-f]{64}$/);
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

export async function readEventRelaySightings(event: string) {
  if (!eventId.safeParse(event).success) return null;
  const response = await nostrmashRequest(`/api/v1/events/${event}/seen-on`, {
    timeoutMs: 1800,
  });
  const body = seenOn.safeParse(
    response?.status === 200 ? response.body : null
  ).data;
  return body?.event_id === event
    ? body.seen_on.map((row) => ({ url: row.relay_url, at: row.seen_at }))
    : null;
}
