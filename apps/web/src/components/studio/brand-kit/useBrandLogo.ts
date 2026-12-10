"use client";

import { getBrandAssetUrlForDocuments } from "@/lib/brand-kit";
import type { BrandLogoSource } from "../block-defaults";
import { useActiveBrandKit } from "./useActiveBrandKit";

/*
  The canvas's brand logo as it may enter documents: the kit's logo as soon
  as the scan saved it (see getBrandAssetUrlForDocuments for what is still
  kept out), or null when the canvas has no saved kit or the kit has no
  usable logo. The single source the palette click, drag, empty-column drop,
  section gallery pool and agent image fill all use for logo slots — never
  read `brandKit.logoUrl` directly from document-writing code.
*/
export function useBrandLogo(): BrandLogoSource | null {
  const { brandKit, hasSavedKit } = useActiveBrandKit();
  if (!hasSavedKit) {
    return null;
  }
  const logoUrl = getBrandAssetUrlForDocuments({ brandKit, kind: "logo" });
  if (logoUrl === null) {
    return null;
  }
  return { src: logoUrl, alt: `${brandKit.name} logo` };
}
