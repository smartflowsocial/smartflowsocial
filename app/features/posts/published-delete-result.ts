import { z } from "zod";

const publishedDeleteItem = z.object({
  id: z.string().min(1),
  type: z.enum(["post", "longform"]),
});

export const publishedDeleteResponse = z.object({
  success: z.boolean(),
  results: z
    .array(
      publishedDeleteItem.extend({
        outcome: z.enum(["deleted", "rejected", "unconfirmed"]),
      })
    )
    .min(1),
});

export type PublishedDeleteItem = z.infer<typeof publishedDeleteItem>;
export type PublishedDeleteResult = z.infer<
  typeof publishedDeleteResponse
>["results"][number];

export function publishedDeleteKey(item: PublishedDeleteItem): string {
  return `${item.type}:${item.id}`;
}
