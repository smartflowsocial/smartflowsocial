import { z } from "zod";

import {
  creatorHistoryCustodyEnabled,
  protectCreatorHistorySources,
} from "~/features/analytics/data/checkpoint-custody.server";
import { prisma } from "~/lib/prisma.server";

import { reservePersistedPostReferences } from "./post-reference-custody.server";

const payloadSchema = z.discriminatedUnion("scope", [
  z.object({
    userId: z.string(),
    scope: z.literal("creator"),
    eventId: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  z.object({
    userId: z.string(),
    scope: z.literal("references"),
    article: z.boolean(),
  }),
]);

export async function processPublicationRetention(
  postId: string,
  rawPayload: unknown
) {
  const payload = payloadSchema.parse(rawPayload);
  await prisma.$transaction(
    async (tx) => {
      if (payload.scope === "creator") {
        const publication = await tx.analyticsQueuePublication.findUnique({
          where: {
            userId_eventId: {
              userId: payload.userId,
              eventId: payload.eventId,
            },
          },
          select: { kind: true },
        });
        if (publication?.kind !== 1) return;
        if (!creatorHistoryCustodyEnabled())
          throw new Error("Creator custody is unconfigured");
        await protectCreatorHistorySources(tx, [payload.eventId]);
        return;
      }
      const where = { id: postId, userId: payload.userId };
      const post = payload.article
        ? await tx.longFormPost.findUnique({ where })
        : await tx.post.findUnique({ where });
      if (post) await reservePersistedPostReferences(tx, post);
    },
    { maxWait: 1000, timeout: 5000 }
  );
}
