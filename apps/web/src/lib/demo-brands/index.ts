import { buildDemoDrafts } from "./drafts/build-demo-drafts";
import type { BrandKit } from "@/lib/brand-kit";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/site-origin";
import { buildDemoBrandKitForOrigin, DEMO_BRAND_KITS } from "./kits";

/*
  The demo brands a first-time visitor can land on: each one a real brand kit
  scraped from the brand's homepage (./kits, with locally hosted images) and
  a few finished drafts built from it (./drafts).
*/
export const DEMO_BRANDS = DEMO_BRAND_KITS;

export type DemoBrand = (typeof DEMO_BRANDS)[number];

export const DEMO_BRAND_SLUGS: readonly string[] = DEMO_BRANDS.map((brand) => brand.slug);

export function findDemoBrand(slug: string): DemoBrand | undefined {
  return DEMO_BRANDS.find((brand) => brand.slug === slug);
}

/*
  The origin demo brand assets are served from once they are stored.

  The drafts and the kit are saved with absolute image URLs (test sends and
  HTML export need them, and saveBrandKit only accepts absolute URLs). Those
  URLs used to take the origin of whatever tab seeded them, so a canvas seeded
  on http://localhost:3110 kept pointing there and every demo image broke as
  soon as the app ran on another port or host. The production site serves the
  same files from public/demo-brands on every deploy, so it is a base that
  stays valid wherever the document is opened, sent or exported.

  A new or replaced asset under public/demo-brands only shows up here once it
  has been deployed to production.
*/
export const DEMO_BRAND_ASSET_ORIGIN = PRODUCTION_SITE_ORIGIN;

export function buildDemoBrandDrafts(brand: DemoBrand) {
  return buildDemoDrafts(brand, { assetOrigin: DEMO_BRAND_ASSET_ORIGIN });
}

export function buildDemoBrandKit(brand: DemoBrand): BrandKit {
  return buildDemoBrandKitForOrigin({ brand, origin: DEMO_BRAND_ASSET_ORIGIN });
}
