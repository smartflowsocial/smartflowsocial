import { requireAnySubscription } from "~/features/payments";
import { loadTemplatesData } from "~/features/templates";
import { streamLoaderData } from "~/lib/remix/stream-loader-data.server";
import { validateLoaderResponse } from "~/lib/validation/loader-responses.server";
import {
  templatesLoaderDataSchema,
  type TemplatesLoaderData,
} from "~/lib/validation/schemas/loader-responses.schemas";

export async function loadTemplatesValidated(
  userId: string
): Promise<TemplatesLoaderData> {
  return (await loadTemplatesRouteData(userId)).templates;
}

export async function loadTemplatesRouteData(userId: string) {
  await requireAnySubscription(userId);
  return { templates: streamLoaderData(readTemplatesData(userId)) };
}

async function readTemplatesData(userId: string): Promise<TemplatesLoaderData> {
  const data = await loadTemplatesData(userId);
  return validateLoaderResponse(data, templatesLoaderDataSchema);
}
