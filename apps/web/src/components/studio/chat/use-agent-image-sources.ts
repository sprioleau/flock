"use client";

import { useMemo } from "react";
import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { useEditorStore } from "@/lib/editor-store";
import { useActiveBrandKit } from "../brand-kit/useActiveBrandKit";
import { useConfirmedBrandLogo } from "../brand-kit/useConfirmedBrandLogo";
import type { AgentImageSources } from "./agent-image-fill";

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
    };
  }, [key]);
}
