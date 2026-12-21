import type { LoaderFunctionArgs } from "react-router";

import { requireUserId } from "~/features/auth/auth.server";
import { loadCalendarQueueData } from "~/features/posts/server/calendar";
import { streamLoaderData } from "~/lib/remix/stream-loader-data.server";
import { validateLoaderResponse } from "~/lib/validation/loader-responses.server";
import {
  calendarQueueLoaderDataSchema,
  type CalendarQueueLoaderData,
} from "~/lib/validation/schemas/loader-responses.schemas";

export async function loadCalendarQueueValidated(
  request: Request,
  params: LoaderFunctionArgs["params"]
): Promise<CalendarQueueLoaderData> {
  return (await loadCalendarQueueRouteData(request, params)).calendarQueue;
}

export async function loadCalendarQueueRouteData(
  request: Request,
  params: LoaderFunctionArgs["params"]
) {
  const userId = await requireUserId(request);
  return {
    calendarQueue: streamLoaderData(readCalendarQueueData(userId, params)),
  };
}

async function readCalendarQueueData(
  userId: string,
  params: LoaderFunctionArgs["params"]
): Promise<CalendarQueueLoaderData> {
  const queueType = params["queueType"] ?? "all";
  const data = await loadCalendarQueueData(userId, queueType);
  return validateLoaderResponse(data, calendarQueueLoaderDataSchema);
}
