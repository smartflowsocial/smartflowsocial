import { useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useFetcher } from "react-router";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { NativeRadio } from "~/components/ui/native-radio";
import { useDeployment } from "~/features/payments/types";
import { ProviderSelectionSection } from "~/features/settings/components/patterns";
import { BRAND_BLOSSOM_LABEL, BRAND_NAME } from "~/lib/brand";
import { clearUploadProviderCache } from "~/lib/query";
import { cn } from "~/lib/utils";

interface UploadProviderSettingsProps {
  /** Effective provider used for uploads (may differ from stored when SFS is unavailable). */
  uploadProvider: string;
  /** Persisted preference from DB (tier-resolved); used for legacy SFS messaging. */
  uploadProviderStored: string;
  selfHostedS3Available: boolean;
  customBlossomUrl?: string | null;
  isSubscriptionActiveForGating: boolean;
}

function normalizeProviderId(uploadProvider: string): string {
  if (uploadProvider === "BLOSSOM") {
    return "BLOSSOM_PRIMAL";
  }
  return uploadProvider;
}

function isValidHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("https://")) return false;
  try {
    new URL(trimmed);
    return true;
  } catch {
    return false;
  }
}

export function UploadProviderSettings({
  uploadProvider,
  uploadProviderStored,
  selfHostedS3Available,
  customBlossomUrl,
  isSubscriptionActiveForGating,
}: UploadProviderSettingsProps) {
  const queryClient = useQueryClient();
  const fetcher = useFetcher<{ success?: boolean; error?: string }>();
  const isSubmitting =
    fetcher.state === "submitting" &&
    fetcher.formData?.get("_action") === "update_upload_provider";

  const baselineProvider = normalizeProviderId(uploadProvider);
  const baselineCustom = (customBlossomUrl ?? "").trim();

  const [selectedProvider, setSelectedProvider] = useState(baselineProvider);
  const [customBlossomUrlInput, setCustomBlossomUrlInput] = useState(
    customBlossomUrl ?? ""
  );

  useEffect(() => {
    if (fetcher.state !== "idle") return;
    if (fetcher.data?.success) {
      clearUploadProviderCache();
      void queryClient.invalidateQueries({ queryKey: ["upload-provider"] });
    }
  }, [fetcher.state, fetcher.data, queryClient]);

  const isCustomSelected = selectedProvider === "BLOSSOM_CUSTOM";
  const customUrlValid = isValidHttpsUrl(customBlossomUrlInput);
  const customUrlError =
    isCustomSelected && customBlossomUrlInput.trim() && !customUrlValid;

  const isDirty = useMemo(() => {
    if (selectedProvider !== baselineProvider) return true;
    if (selectedProvider === "BLOSSOM_CUSTOM") {
      return customBlossomUrlInput.trim() !== baselineCustom;
    }
    return false;
  }, [
    selectedProvider,
    baselineProvider,
    customBlossomUrlInput,
    baselineCustom,
  ]);

  const storedNorm = normalizeProviderId(uploadProviderStored);
  const hosted = useDeployment().mode === "hosted";
  const isSfsLocked = !isSubscriptionActiveForGating;
  const isLegacyStoredSfs =
    isSfsLocked &&
    storedNorm === "BLOSSOM_SFS" &&
    baselineProvider !== "BLOSSOM_SFS";

  const submitDisabled =
    isSubmitting ||
    !isDirty ||
    (isCustomSelected && !customUrlValid) ||
    (isSfsLocked && selectedProvider === "BLOSSOM_SFS");

  const optionRowBase =
    "flex items-start space-x-3 rounded-lg border p-3 motion-fast";
  const optionRowSelected = "border-brand bg-surface-hover/30";

  const ctaLabel = (() => {
    if (!isDirty) return "Save provider";
    if (selectedProvider === "BLOSSOM_CUSTOM") return "Save custom provider";
    return "Save provider";
  })();

  return (
    <ProviderSelectionSection
      title="Media upload provider"
      description="Choose how your media files are stored and served."
      className={cn("transition-shadow", isDirty && "ring-border/80 ring-1")}
    >
      <fetcher.Form method="post">
        <input type="hidden" name="_action" value="update_upload_provider" />

        <div className="space-y-3">
          {selfHostedS3Available ? (
            <div
              className={cn(
                optionRowBase,
                selectedProvider === "S3" && optionRowSelected
              )}
            >
              <NativeRadio
                id="upload-s3"
                name="uploadProvider"
                value="S3"
                checked={selectedProvider === "S3"}
                onChange={() => setSelectedProvider("S3")}
                className="mt-1 shrink-0"
              />
              <div className="flex-1">
                <label
                  htmlFor="upload-s3"
                  className="text-text block text-sm font-medium"
                >
                  Server object storage
                </label>
                <p className="text-text-secondary mt-1 text-xs">
                  Uploads use the S3 bucket configured by this server’s
                  operator.
                </p>
              </div>
            </div>
          ) : null}

          <div
            className={cn(
              optionRowBase,
              (selectedProvider === "BLOSSOM_PRIMAL" ||
                selectedProvider === "BLOSSOM") &&
                optionRowSelected
            )}
          >
            <NativeRadio
              id="blossom-primal"
              name="uploadProvider"
              value="BLOSSOM_PRIMAL"
              checked={
                selectedProvider === "BLOSSOM_PRIMAL" ||
                selectedProvider === "BLOSSOM"
              }
              onChange={() => setSelectedProvider("BLOSSOM_PRIMAL")}
              className="mt-1 shrink-0"
            />
            <div className="flex-1">
              <label
                htmlFor="blossom-primal"
                className="text-text block text-sm font-medium"
              >
                Primal Blossom (NOSTR)
              </label>
              <p className="text-text-secondary mt-1 text-xs">
                primal.net · files upload to that third-party server
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge variant="default">Default for Free plan</Badge>
                <Badge variant="outline">Fast CDN</Badge>
              </div>
            </div>
          </div>

          <div
            className={cn(
              optionRowBase,
              selectedProvider === "BLOSSOM_BLOSSTR" && optionRowSelected
            )}
          >
            <NativeRadio
              id="blossom-blosstr"
              name="uploadProvider"
              value="BLOSSOM_BLOSSTR"
              checked={selectedProvider === "BLOSSOM_BLOSSTR"}
              onChange={() => setSelectedProvider("BLOSSOM_BLOSSTR")}
              className="mt-1 shrink-0"
            />
            <div className="flex-1">
              <label
                htmlFor="blossom-blosstr"
                className="text-text block text-sm font-medium"
              >
                Blosstr Blossom (NOSTR)
              </label>
              <p className="text-text-secondary mt-1 text-xs">
                blosstr.com - third-party Blosstr account
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge variant="default">Subscription required</Badge>
              </div>
            </div>
          </div>

          {!hosted ? null : isSfsLocked ? (
            <div
              className={cn(
                optionRowBase,
                "border-text-secondary/25 bg-surface-hover/20"
              )}
            >
              <div className="text-text-secondary mt-0.5">
                <Lock className="h-4 w-4" aria-hidden />
              </div>
              <div className="flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-text text-sm font-medium">
                    {BRAND_BLOSSOM_LABEL} (NOSTR)
                  </span>
                  <Badge variant="secondary">Paid feature</Badge>
                  <Badge variant="outline">Locked on Free plan</Badge>
                </div>
                <p className="text-text-secondary text-xs">
                  Files go to the Blossom server configured by
                  BLOSSOM_SFS_API_URL. The hosted service uses
                  blossom-api.smartflow.social. A self-hosted server does not
                  contact that host unless the operator sets the URL.
                </p>
                {isLegacyStoredSfs ? (
                  <p className="text-text-secondary text-xs">
                    Previously selected - unavailable on your current plan.
                    Uploads use your effective provider above until you upgrade.
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="default">Default for paid plan</Badge>
                  <Badge variant="outline">Subscription required</Badge>
                </div>
                <Button variant="secondary" size="sm" asChild>
                  <Link to="/plans">Upgrade to use {BRAND_BLOSSOM_LABEL}</Link>
                </Button>
              </div>
            </div>
          ) : (
            <div
              className={cn(
                optionRowBase,
                selectedProvider === "BLOSSOM_SFS" && optionRowSelected
              )}
            >
              <NativeRadio
                id="blossom-sfs"
                name="uploadProvider"
                value="BLOSSOM_SFS"
                checked={selectedProvider === "BLOSSOM_SFS"}
                onChange={() => setSelectedProvider("BLOSSOM_SFS")}
                className="mt-1 shrink-0"
              />
              <div className="flex-1">
                <label
                  htmlFor="blossom-sfs"
                  className="text-text block text-sm font-medium"
                >
                  {BRAND_BLOSSOM_LABEL} (NOSTR)
                </label>
                <p className="text-text-secondary mt-1 text-xs">
                  Files go to the Blossom server configured by
                  BLOSSOM_SFS_API_URL. The hosted service uses
                  blossom-api.smartflow.social. A self-hosted server does not
                  contact that host unless the operator sets the URL.
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Badge variant="default">Default for paid plan</Badge>
                  <Badge variant="outline">Subscription required</Badge>
                </div>
              </div>
            </div>
          )}

          <div
            className={cn(
              optionRowBase,
              selectedProvider === "BLOSSOM_CUSTOM" && optionRowSelected
            )}
          >
            <NativeRadio
              id="blossom-custom"
              name="uploadProvider"
              value="BLOSSOM_CUSTOM"
              checked={selectedProvider === "BLOSSOM_CUSTOM"}
              onChange={() => setSelectedProvider("BLOSSOM_CUSTOM")}
              className="mt-1 shrink-0"
            />
            <div className="flex-1">
              <label
                htmlFor="blossom-custom"
                className="text-text block text-sm font-medium"
              >
                Custom Blossom provider
              </label>
              <p className="text-text-secondary mt-2 text-xs leading-relaxed">
                Use your own trusted HTTPS Blossom endpoint for uploads from
                {BRAND_NAME}. Only HTTPS URLs are accepted;{" "}
                <span className="text-text/90">
                  format is validated when you save
                </span>
                . Uploads use this endpoint as the primary media server.
              </p>
              <Input
                type="url"
                name="customBlossomUrl"
                value={customBlossomUrlInput}
                onChange={(event) =>
                  setCustomBlossomUrlInput(event.target.value)
                }
                disabled={!isCustomSelected}
                placeholder="https://your-blossom.example.com"
                className={cn(
                  "bg-canvas mt-3 text-sm",
                  customUrlError && "border-danger"
                )}
                aria-invalid={customUrlError ? true : undefined}
              />
              {customUrlError ? (
                <p className="text-danger mt-1 text-xs">
                  Enter a valid HTTPS URL.
                </p>
              ) : (
                <p className="text-text-secondary mt-2 text-xs">
                  Must start with https://
                </p>
              )}
            </div>
          </div>
        </div>

        {fetcher.state === "idle" && fetcher.data?.error ? (
          <p className="text-danger mt-4 text-sm">{fetcher.data.error}</p>
        ) : null}

        {isDirty ? (
          <p className="text-text-secondary mt-4 text-xs">Unsaved changes</p>
        ) : null}

        <div className="mt-6 flex justify-end">
          <Button type="submit" disabled={submitDisabled}>
            {isSubmitting ? "Saving…" : ctaLabel}
          </Button>
        </div>
      </fetcher.Form>
    </ProviderSelectionSection>
  );
}
