"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { useEditorStore } from "@/lib/editor-store";
import { useActiveBrandKit } from "../brand-kit/useActiveBrandKit";
import { useConfirmedBrandLogo } from "../brand-kit/useConfirmedBrandLogo";
import { collectDraftImagesForAgent, type AgentImageSources } from "./agent-image-fill";

/*
  The images the agent may place in sections it builds: the session's
  library, the canvas brand kit's scraped source images, and the kit's
  CONFIRMED logo. Same queries the section gallery's image pool uses, so the
  agent and the gallery agree on what "your images" means. Stable identity
  until the contents change.
*/
export function useAgentImageSources(): AgentImageSources {
  const sessionId = useEditorStore((state) => state.authorId);
  const libraryAssets = useQuery(
    api.assets.listForSession,
    sessionId === null ? "skip" : { sessionId },
  );
  const { brandKit, hasSavedKit } = useActiveBrandKit();
  const brandLogo = useConfirmedBrandLogo();
  const brandLogoUrl = brandLogo?.src ?? null;
  const sourceImages = hasSavedKit ? brandKit.sourceImages : undefined;
  const key = JSON.stringify({
    library: (libraryAssets ?? []).map((asset) => [asset.url, asset.kind]),
    brand: (sourceImages ?? []).map((image) => image.url),
    logo: brandLogoUrl,
  });
  /*
    Joined into one string so an edit that leaves the draft's photos alone
    does not re-render the chat.
  */
  const draftPhotoKey = useEditorStore((state) => collectDraftImagesForAgent(state.doc).photos.join("\n"));
  const photoUrls = useMemo(() => {
    const parsed = JSON.parse(key) as { library: [string, string][]; brand: string[] };
    const draftPhotos = draftPhotoKey === "" ? [] : draftPhotoKey.split("\n");
    return [...draftPhotos, ...parsed.brand, ...parsed.library.map(([url]) => url)];
  }, [key, draftPhotoKey]);
  const imageAspects = useImageAspects(photoUrls);
  return useMemo(() => {
    const parsed = JSON.parse(key) as {
      library: [string, string][];
      brand: string[];
      logo: string | null;
    };
    return {
      libraryImages: parsed.library.map(([url, kind]) => ({ url, kind })),
      brandImageUrls: parsed.brand,
      brandLogoUrl: parsed.logo,
      imageAspects,
    };
  }, [key, imageAspects]);
}

/*
  Most images the agent may place carry no stored size, so each one is
  loaded once in the background and its natural width / height recorded.
  A fill-row slot uses this to avoid cropping a wide screenshot down to its
  middle (see agent-image-fill). Images still loading are simply absent.
*/
const MAX_MEASURED_IMAGES = 24;
const measuredAspects = new Map<string, number>();

function useImageAspects(urls: readonly string[]): ReadonlyMap<string, number> {
  const [aspects, setAspects] = useState<ReadonlyMap<string, number>>(() => new Map(measuredAspects));
  useEffect(() => {
    let isCancelled = false;
    const pending = urls.slice(0, MAX_MEASURED_IMAGES).filter((url) => !measuredAspects.has(url));
    for (const url of pending) {
      const image = new Image();
      image.onload = () => {
        if (image.naturalWidth === 0 || image.naturalHeight === 0) return;
        measuredAspects.set(url, image.naturalWidth / image.naturalHeight);
        if (!isCancelled) setAspects(new Map(measuredAspects));
      };
      image.src = url;
    }
    return () => {
      isCancelled = true;
    };
  }, [urls]);
  return aspects;
}
