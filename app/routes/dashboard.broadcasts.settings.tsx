import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { redirect, data, Form, useLoaderData } from "react-router";
import { z } from "zod";

import { Button } from "~/components/ui/button";
import { requireUserId } from "~/features/auth/auth.server";
import {
  findUserBroadcastSettings,
  updateUserBroadcastSettings,
} from "~/features/broadcast/repositories/broadcast-settings-data.server";
import {
  campaignFieldClassNames,
  campaignSelectClassNames,
} from "~/features/campaign-ui";
import { requireAnySubscription } from "~/features/payments";
import { PublishingPageHeader } from "~/features/posts/ui";
import { withCSRFProtection } from "~/lib/csrf.server";

const settingsSchema = z.object({
  defaultDeliveryMode: z.string().optional(),
  defaultSendStrategy: z.string().optional(),
  failurePausePercent: z.coerce.number().min(0).max(100).optional(),
  minDaysBetweenRemessage: z.coerce.number().min(0).max(365).optional(),
});

interface BroadcastSettings {
  defaultDeliveryMode: string | null;
  defaultSendStrategy: string | null;
  failurePausePercent: number | null;
  minDaysBetweenRemessage: number | null;
}

function readBroadcastSettings(
  raw: Awaited<ReturnType<typeof findUserBroadcastSettings>>
): BroadcastSettings {
  const record =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const text = (key: string): string | null =>
    typeof record[key] === "string" ? record[key] : null;
  const number = (key: string): number | null =>
    typeof record[key] === "number" ? record[key] : null;
  return {
    defaultDeliveryMode: text("defaultDeliveryMode"),
    defaultSendStrategy: text("defaultSendStrategy"),
    failurePausePercent: number("failurePausePercent"),
    minDaysBetweenRemessage: number("minDaysBetweenRemessage"),
  };
}

export async function loader({ request }: LoaderFunctionArgs) {
  const userId = await requireUserId(request);
  await requireAnySubscription(userId);

  const settings = readBroadcastSettings(
    await findUserBroadcastSettings(userId)
  );
  return { settings };
}

export const action = withCSRFProtection(handleAction);

async function handleAction({ request }: ActionFunctionArgs) {
  const userId = await requireUserId(request);
  await requireAnySubscription(userId);

  const form = await request.formData();
  const parsed = settingsSchema.safeParse({
    defaultDeliveryMode: form.get("defaultDeliveryMode") ?? undefined,
    defaultSendStrategy: form.get("defaultSendStrategy") ?? undefined,
    failurePausePercent: form.get("failurePausePercent") ?? undefined,
    minDaysBetweenRemessage: form.get("minDaysBetweenRemessage") ?? undefined,
  });
  if (!parsed.success) {
    return data({ error: "Invalid settings" }, { status: 400 });
  }

  await updateUserBroadcastSettings(userId, parsed.data);
  return redirect("/dashboard/broadcasts/settings");
}

export default function BroadcastSettingsRoute() {
  const { settings } = useLoaderData<typeof loader>();

  return (
    <div className="w-full min-w-0 space-y-6">
      <PublishingPageHeader
        title="Broadcast settings"
        subtitle="Defaults for new campaigns (plan limits still apply)."
      />

      <Form method="post" className="max-w-xl space-y-4">
        <div>
          <label
            htmlFor="broadcast-default-delivery"
            className="mb-1 block text-sm font-medium"
          >
            Default delivery mode
          </label>
          <select
            id="broadcast-default-delivery"
            name="defaultDeliveryMode"
            defaultValue={settings.defaultDeliveryMode ?? "BEST_COMPATIBILITY"}
            className={campaignSelectClassNames}
          >
            <option value="BEST_COMPATIBILITY">Best compatibility</option>
            <option value="NIP04_ONLY">NIP-04 only</option>
            <option value="NIP17_ONLY">NIP-17 only</option>
            <option value="NIP17_FALLBACK_NIP04">NIP-17 then NIP-04</option>
            <option value="BOTH">Expert: send both</option>
          </select>
        </div>
        <div>
          <label
            htmlFor="broadcast-default-strategy"
            className="mb-1 block text-sm font-medium"
          >
            Default send strategy
          </label>
          <select
            id="broadcast-default-strategy"
            name="defaultSendStrategy"
            defaultValue={settings.defaultSendStrategy ?? "STANDARD"}
            className={campaignSelectClassNames}
          >
            <option value="STANDARD">Standard</option>
            <option value="STAGGERED">Staggered</option>
          </select>
        </div>
        <div>
          <label
            htmlFor="broadcast-failure-pause"
            className="mb-1 block text-sm font-medium"
          >
            Pause campaign if failure rate exceeds (%)
          </label>
          <input
            id="broadcast-failure-pause"
            type="number"
            name="failurePausePercent"
            min={0}
            max={100}
            defaultValue={settings.failurePausePercent ?? 50}
            className={campaignFieldClassNames}
          />
        </div>
        <div>
          <label
            htmlFor="broadcast-min-days-remessage"
            className="mb-1 block text-sm font-medium"
          >
            Min days before re-messaging same recipient (future)
          </label>
          <input
            id="broadcast-min-days-remessage"
            type="number"
            name="minDaysBetweenRemessage"
            min={0}
            max={365}
            defaultValue={settings.minDaysBetweenRemessage ?? 7}
            className={campaignFieldClassNames}
          />
        </div>
        <Button type="submit">Save</Button>
      </Form>
    </div>
  );
}
