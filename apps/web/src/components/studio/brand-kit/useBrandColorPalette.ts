"use client";

import { useMemo } from "react";
import { getAllBrandKitSwatches, getBrandKitPalette, type BrandPaletteSwatch } from "@/lib/brand-kit";
import { useActiveBrandKit } from "./useActiveBrandKit";

/*
  The active brand kit's palette for the color picker: `core` is the short
  row (up to 4 main colors, look-alikes merged) and `all` is every brand
  color for the "All brand colors" disclosure. Both empty when the session
  has no SAVED kit (the mock fallback is not the user's brand — "no kit → no
  swatch row"). Reactive: saving or clearing a kit updates every open picker
  live.
*/
export function useBrandColorPalette(): { core: BrandPaletteSwatch[]; all: BrandPaletteSwatch[] } {
  const { brandKit, hasSavedKit } = useActiveBrandKit();
  return useMemo(
    () =>
      hasSavedKit
        ? { core: getBrandKitPalette(brandKit), all: getAllBrandKitSwatches(brandKit) }
        : { core: [], all: [] },
    [brandKit, hasSavedKit],
  );
}
