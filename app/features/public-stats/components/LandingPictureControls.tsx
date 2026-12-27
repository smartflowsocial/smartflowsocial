import { useEffect } from "react";
import { useFetcher } from "react-router";

import { Switch } from "~/components/ui/switch";
import { useDeployment } from "~/features/payments/types";
import { ToggleRowSection } from "~/features/settings/components/patterns";

interface Presence {
  available?: boolean;
  hideFromLanding?: boolean;
  showNotice?: boolean;
  ok?: boolean;
}

const ENDPOINT = "/api/landing-presence";

export function LandingPictureSettings() {
  const fetcher = useFetcher<Presence>();
  const hosted = useDeployment().mode === "hosted";

  useEffect(() => {
    void fetcher.load(ENDPOINT);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetcher identity changes every render
  }, []);

  if (!fetcher.data?.available) return null;
  const hide = fetcher.data.hideFromLanding === true;
  const label = hosted
    ? "Show my picture on smartflow.social"
    : "Show my picture in this installation’s public stats";
  const shown = !hide;

  return (
    <ToggleRowSection
      label={label}
      description="Your public Nostr picture and name appear with other people who published in the last 30 days. No posts or numbers are shown per account."
      control={
        <Switch
          checked={shown}
          disabled={fetcher.state !== "idle"}
          aria-label={label}
          onCheckedChange={(next) => {
            const formData = new FormData();
            formData.set("intent", "visibility");
            formData.set("hideFromLanding", next ? "false" : "true");
            void fetcher.submit(formData, { method: "post", action: ENDPOINT });
          }}
        />
      }
    />
  );
}

export function LandingPictureNotice() {
  const loader = useFetcher<Presence>();
  const hosted = useDeployment().mode === "hosted";
  const dismiss = useFetcher<Presence>();

  useEffect(() => {
    void loader.load(ENDPOINT);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetcher identity changes every render
  }, []);

  if (!loader.data?.showNotice || dismiss.data?.ok) return null;

  return (
    <div className="border-border/60 bg-card border-b">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-6">
        <p className="min-w-0 flex-1 basis-[14rem] text-sm leading-6 wrap-anywhere">
          {hosted
            ? "Your picture now appears in the “who uses it” row on smartflow.social. Turn it off in Settings."
            : "Your public Nostr picture may appear in this installation’s public stats. Turn it off in Settings."}
        </p>
        <button
          type="button"
          className="focus-ring min-h-11 shrink-0 text-sm font-semibold"
          onClick={() => {
            const formData = new FormData();
            formData.set("intent", "dismiss");
            void dismiss.submit(formData, { method: "post", action: ENDPOINT });
          }}
        >
          Got it
        </button>
      </div>
    </div>
  );
}
