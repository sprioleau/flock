"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { useEditorStore } from "@/lib/editor-store";
import { useActiveBrandKit } from "../brand-kit/useActiveBrandKit";
import { useBrandLogo } from "../brand-kit/useBrandLogo";
import {
  computeImageFingerprint,
  FINGERPRINT_SAMPLE_HEIGHT,
  FINGERPRINT_SAMPLE_WIDTH,
  type ImageFingerprint,
} from "@/lib/image-fingerprint";
import { buildImageDescriptions } from "@/lib/image-slot-match";
import { requestImageRegions } from "@/lib/image-regions/request-image-regions";
import { buildSafeZoneMap, listUnanalyzedUrls, type StoredImageAnalysis } from "@/lib/image-regions/safe-zone-map";
import { collectDraftImagesForAgent, type AgentImageSources } from "./agent-image-fill";

/*
  The images the agent may place in sections it builds: the session's
  library, the canvas brand kit's scraped source images, and the kit's
  logo. Same queries the section gallery's image pool uses, so the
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
  const brandLogo = useBrandLogo();
  const brandLogoUrl = brandLogo?.src ?? null;
  const sourceImages = hasSavedKit ? brandKit.sourceImages : undefined;
  const logoVariants = hasSavedKit ? brandKit.logoVariants : undefined;
  const brandName = hasSavedKit ? brandKit.name : undefined;
  const key = JSON.stringify({
    library: (libraryAssets ?? []).map((asset) => [asset.url, asset.kind]),
    brand: (sourceImages ?? []).map((image) => image.url),
    descriptions: [
      ...buildImageDescriptions({
        sourceImages: sourceImages ?? [],
        libraryImages: (libraryAssets ?? []).map((asset) => ({
          url: asset.url,
          name: asset.name,
          ...(asset.alt === undefined ? {} : { alt: asset.alt }),
          ...(asset.prompt === undefined ? {} : { prompt: asset.prompt }),
        })),
      }),
    ],
    brandName: brandName ?? null,
    logo: brandLogoUrl,
    logoVariants: (logoVariants ?? []).map((variant) => variant.url),
    analyses: [...(sourceImages ?? []), ...(libraryAssets ?? [])].map(toStoredAnalysis),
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
  const imageFingerprints = useImageFingerprints(photoUrls);
  /*
    Images stored before safe zones existed are analysed the first time the
    agent may crop them: here, when its image pool is assembled. The route
    skips anything already analysed or not the caller's.
  */
  useEffect(() => {
    const { analyses } = JSON.parse(key) as { analyses: StoredImageAnalysis[] };
    const unanalyzed = new Set(listUnanalyzedUrls(analyses));
    requestImageRegions(photoUrls.filter((url) => unanalyzed.has(url)));
  }, [key, photoUrls]);
  return useMemo(() => {
    const parsed = JSON.parse(key) as {
      library: [string, string][];
      brand: string[];
      logo: string | null;
      logoVariants: string[];
      descriptions: [string, string][];
      brandName: string | null;
      analyses: StoredImageAnalysis[];
    };
    const imageSafeZones = buildSafeZoneMap(parsed.analyses);
    return {
      libraryImages: parsed.library.map(([url, kind]) => ({ url, kind })),
      brandImageUrls: parsed.brand,
      brandLogoUrl: parsed.logo,
      brandLogoVariantUrls: parsed.logoVariants,
      imageDescriptions: new Map(parsed.descriptions),
      ...(parsed.brandName === null ? {} : { brandName: parsed.brandName }),
      imageAspects,
      imageFingerprints,
      ...(imageSafeZones.size === 0 ? {} : { imageSafeZones }),
    };
  }, [key, imageAspects, imageFingerprints]);
}

function toStoredAnalysis(row: StoredImageAnalysis): StoredImageAnalysis {
  return {
    url: row.url,
    ...(row.regions === undefined ? {} : { regions: row.regions }),
    ...(row.focalPoint === undefined ? {} : { focalPoint: row.focalPoint }),
    ...(row.width === undefined ? {} : { width: row.width }),
    ...(row.height === undefined ? {} : { height: row.height }),
    ...(row.isPhoto === undefined ? {} : { isPhoto: row.isPhoto }),
    ...(row.analysisVersion === undefined ? {} : { analysisVersion: row.analysisVersion }),
  };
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

/*
  Each image is also drawn once onto a tiny canvas and fingerprinted (see
  lib/image-fingerprint), so the agent can tell near-identical shots apart
  and spread them out. Reading pixels needs the image host to allow
  cross-origin reads (Convex storage does; many scraped sites do not); an
  image that cannot be read is simply absent and compared by address only.
*/
const fingerprints = new Map<string, ImageFingerprint>();
const unreadableImages = new Set<string>();

function useImageFingerprints(urls: readonly string[]): ReadonlyMap<string, ImageFingerprint> {
  const [measured, setMeasured] = useState<ReadonlyMap<string, ImageFingerprint>>(() => new Map(fingerprints));
  useEffect(() => {
    let isCancelled = false;
    const pending = urls
      .slice(0, MAX_MEASURED_IMAGES)
      .filter((url) => !fingerprints.has(url) && !unreadableImages.has(url));
    for (const url of pending) {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => {
        const fingerprint = readFingerprint(image);
        if (fingerprint === null) {
          unreadableImages.add(url);
          return;
        }
        fingerprints.set(url, fingerprint);
        if (!isCancelled) setMeasured(new Map(fingerprints));
      };
      image.onerror = () => {
        unreadableImages.add(url);
      };
      image.src = url;
    }
    return () => {
      isCancelled = true;
    };
  }, [urls]);
  return measured;
}

function readFingerprint(image: HTMLImageElement): ImageFingerprint | null {
  const canvas = document.createElement("canvas");
  canvas.width = FINGERPRINT_SAMPLE_WIDTH;
  canvas.height = FINGERPRINT_SAMPLE_HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) return null;
  try {
    context.drawImage(image, 0, 0, FINGERPRINT_SAMPLE_WIDTH, FINGERPRINT_SAMPLE_HEIGHT);
    const { data } = context.getImageData(0, 0, FINGERPRINT_SAMPLE_WIDTH, FINGERPRINT_SAMPLE_HEIGHT);
    return computeImageFingerprint({ rgba: data, width: FINGERPRINT_SAMPLE_WIDTH, height: FINGERPRINT_SAMPLE_HEIGHT });
  } catch {
    /*
      A tainted canvas (the host sent no CORS header) refuses to be read.
    */
    return null;
  }
}
