import { MAX_BRAND_SOURCE_IMAGES, type BrandKit } from "@/lib/brand-kit";
import * as allbirds from "./allbirds";
import * as patagonia from "./patagonia";
import * as starbucks from "./starbucks";
import type { DemoBrand } from "./types";

export type { DemoBrand, DemoBrandImage, DemoBrandImageRole } from "./types";

/*
  Static demo brands built from real homepage scrapes. Asset URLs are
  root-relative public paths ("/demo-brands/<slug>/..."), so they render
  as-is in the app.
*/
export const DEMO_BRAND_KITS: DemoBrand[] = [patagonia, starbucks, allbirds].map((brand) => ({
  slug: brand.slug,
  name: brand.name,
  kit: brand.kit,
  images: brand.images,
  tagline: brand.tagline,
  products: brand.products,
}));

/*
  The save contract (saveBrandKit) only accepts absolute http(s) URLs for
  representative images, so the fixtures keep their photos in `images`.
  When a demo kit needs to be persisted, project it onto the serving origin:
  asset URLs become absolute and the first images (heroes first) become the
  kit's sourceImages.
*/
export function buildDemoBrandKitForOrigin({
  brand,
  origin,
}: {
  brand: DemoBrand;
  origin: string;
}): BrandKit {
  function toAbsoluteUrl(url: string | undefined): string | undefined {
    return url === undefined ? undefined : new URL(url, origin).toString();
  }
  const rankedImages = [...brand.images].sort(
    (left, right) => Number(right.role === "hero") - Number(left.role === "hero"),
  );
  return {
    ...brand.kit,
    logoUrl: toAbsoluteUrl(brand.kit.logoUrl),
    faviconUrl: toAbsoluteUrl(brand.kit.faviconUrl),
    socialImageUrl: toAbsoluteUrl(brand.kit.socialImageUrl),
    sourceImages: rankedImages.slice(0, MAX_BRAND_SOURCE_IMAGES).map((image) => ({
      url: new URL(image.src, origin).toString(),
      alt: image.alt,
      width: image.width,
      height: image.height,
    })),
  };
}
