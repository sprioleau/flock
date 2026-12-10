"use client";

import { useEffect, useState } from "react";
import { confirmBrandAsset, type ConfirmBrandAssetOutcome } from "@/lib/brand-asset-confirm";
import { isBrandAssetSaved, type BrandKit, type BrandKitAssetKind } from "@/lib/brand-kit";

/*
  Copy the viewer's kit logo and social card into Flock's storage on their
  own — the step a person used to start with "Confirm & save" (owner,
  2026-12: no confirm click).

  The scan already rehosts as soon as it saves (generate route). This covers
  every OTHER way a kit row can hold an address that is not rehosted yet:
  kits saved before the change (read-time, no migration), the starter kit's
  inline SVG, demo kits, kits saved by a connected agent, and a scan whose
  rehost failed transiently. Until the rehost lands, documents already use a
  public https logo straight from the scan (getBrandAssetUrlForDocuments); an
  inline SVG waits for this.

  Once per kit + kind + address per page load: a failure is not retried in a
  loop (the next visit tries again), and two mounted callers share one
  request instead of uploading twice.
*/
const rehostRequests = new Map<string, Promise<ConfirmBrandAssetOutcome>>();

function getRehostKey({
  kitId,
  kind,
  url,
}: {
  kitId: string;
  kind: BrandKitAssetKind;
  url: string;
}): string {
  return `${kitId}\n${kind}\n${url}`;
}

/*
  Start (or join) the rehost of one asset. Exported for the panel's typed
  "Logo from an image address", which needs the outcome of the same request.
*/
export function rehostBrandAssetOnce({
  sessionId,
  kitId,
  kind,
  url,
}: {
  sessionId: string;
  kitId: string;
  kind: BrandKitAssetKind;
  url: string;
}): Promise<ConfirmBrandAssetOutcome> {
  const key = getRehostKey({ kitId, kind, url });
  const existing = rehostRequests.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const request = confirmBrandAsset({ sessionId, kind });
  rehostRequests.set(key, request);
  return request;
}

export type BrandAssetRehostFailures = Partial<Record<BrandKitAssetKind, string>>;

/*
  Rehost whatever the kit holds that is not rehosted yet. Returns the
  failure message per kind, for the panel's asset cards (an address that
  could not be copied stays visible with a way to retry or remove it) and
  `retry`, which runs a failed kind once more.
*/
export function useAutoSaveBrandAssets({
  sessionId,
  kitId,
  brandKit,
}: {
  sessionId: string | null;
  /*
    The VIEWER's own saved kit: the route only ever acts on the session's
    active kit, so a kit somebody else bound to the canvas is never passed.
  */
  kitId: string | null;
  brandKit: Pick<
    BrandKit,
    "logoUrl" | "logoConfirmedAtMs" | "socialImageUrl" | "socialImageConfirmedAtMs"
  > | null;
}): { failures: BrandAssetRehostFailures; retry: (kind: BrandKitAssetKind) => void } {
  const [failures, setFailures] = useState<Record<string, string>>({});
  const logoUrl = brandKit?.logoUrl;
  const socialImageUrl = brandKit?.socialImageUrl;
  const isLogoSaved =
    brandKit !== null && isBrandAssetSaved({ brandKit, kind: "logo" });
  const isSocialCardSaved =
    brandKit !== null && isBrandAssetSaved({ brandKit, kind: "socialCard" });

  useEffect(() => {
    if (sessionId === null || kitId === null) {
      return;
    }
    let isCancelled = false;
    const pending: { kind: BrandKitAssetKind; url: string | undefined; isSaved: boolean }[] = [
      { kind: "logo", url: logoUrl, isSaved: isLogoSaved },
      { kind: "socialCard", url: socialImageUrl, isSaved: isSocialCardSaved },
    ];
    for (const { kind, url, isSaved } of pending) {
      if (url === undefined || isSaved) {
        continue;
      }
      const key = getRehostKey({ kitId, kind, url });
      void rehostBrandAssetOnce({ sessionId, kitId, kind, url }).then((outcome) => {
        if (isCancelled || outcome.isOk) {
          return;
        }
        setFailures((current) => ({ ...current, [key]: outcome.message }));
      });
    }
    return () => {
      isCancelled = true;
    };
  }, [sessionId, kitId, logoUrl, socialImageUrl, isLogoSaved, isSocialCardSaved]);

  const retry = (kind: BrandKitAssetKind): void => {
    const url = kind === "logo" ? logoUrl : socialImageUrl;
    if (sessionId === null || kitId === null || url === undefined) {
      return;
    }
    const key = getRehostKey({ kitId, kind, url });
    rehostRequests.delete(key);
    setFailures((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    void rehostBrandAssetOnce({ sessionId, kitId, kind, url }).then((outcome) => {
      if (!outcome.isOk) {
        setFailures((current) => ({ ...current, [key]: outcome.message }));
      }
    });
  };

  if (kitId === null) {
    return { failures: {}, retry };
  }
  const result: BrandAssetRehostFailures = {};
  if (logoUrl !== undefined && !isLogoSaved) {
    const message = failures[getRehostKey({ kitId, kind: "logo", url: logoUrl })];
    if (message !== undefined) result.logo = message;
  }
  if (socialImageUrl !== undefined && !isSocialCardSaved) {
    const message = failures[getRehostKey({ kitId, kind: "socialCard", url: socialImageUrl })];
    if (message !== undefined) result.socialCard = message;
  }
  return { failures: result, retry };
}
