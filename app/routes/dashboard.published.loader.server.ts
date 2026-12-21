import { requireUserId } from "~/features/auth/auth.server";
import { requireAnySubscription } from "~/features/payments";
import { getPublishedDashboardData } from "~/features/posts/server/publishing";
import { appUrlFromRequest } from "~/lib/app-url";
import { streamLoaderData } from "~/lib/remix/stream-loader-data.server";
import { validateLoaderResponse } from "~/lib/validation/loader-responses.server";
import {
  publishedPostsLoaderDataSchema,
  type PublishedPostsLoaderData,
} from "~/lib/validation/schemas/loader-responses.schemas";

export async function loadPublishedData(
  request: Request,
  params: { queueType?: string }
): Promise<PublishedPostsLoaderData> {
  return (await loadPublishedRouteData(request, params)).published;
}

export async function loadPublishedRouteData(
  request: Request,
  params: { queueType?: string }
) {
  const userId = await requireUserId(request);
  await requireAnySubscription(userId);
  return {
    published: streamLoaderData(readPublishedData(userId, request, params)),
  };
}

async function readPublishedData(
  userId: string,
  request: Request,
  params: { queueType?: string }
): Promise<PublishedPostsLoaderData> {
  const url = appUrlFromRequest(request);
  const data = await getPublishedDashboardData({ userId, params, url });
  return validateLoaderResponse(data, publishedPostsLoaderDataSchema);
}
