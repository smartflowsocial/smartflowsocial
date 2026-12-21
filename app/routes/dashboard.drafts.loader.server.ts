import type { LoaderFunctionArgs } from "react-router";

import { requireUserId } from "~/features/auth/auth.server";
import { requireAnySubscription } from "~/features/payments";
import { loadDraftsData } from "~/features/posts/server/drafts";
import { appUrlFromRequest } from "~/lib/app-url";
import { streamLoaderData } from "~/lib/remix/stream-loader-data.server";
import { validateLoaderResponse } from "~/lib/validation/loader-responses.server";
import {
  draftsLoaderDataSchema,
  type DraftsLoaderData,
} from "~/lib/validation/schemas/loader-responses.schemas";

export async function loadDraftsValidated(
  request: Request,
  params: LoaderFunctionArgs["params"]
): Promise<DraftsLoaderData> {
  return (await loadDraftsRouteData(request, params)).drafts;
}

export async function loadDraftsRouteData(
  request: Request,
  params: LoaderFunctionArgs["params"]
) {
  const userId = await requireUserId(request);
  await requireAnySubscription(userId);
  return { drafts: streamLoaderData(readDraftsData(userId, request, params)) };
}

async function readDraftsData(
  userId: string,
  request: Request,
  params: LoaderFunctionArgs["params"]
): Promise<DraftsLoaderData> {
  const url = appUrlFromRequest(request);

  const queueType =
    url.searchParams.get("queueType") ?? params["queueType"] ?? "all";
  const page = parseInt(url.searchParams.get("page") ?? "1", 10);
  const limit = 20;

  const data = await loadDraftsData(userId, queueType, page, limit);
  return validateLoaderResponse(data, draftsLoaderDataSchema);
}
