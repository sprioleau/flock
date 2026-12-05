import { buildDemoDrafts } from "./drafts/build-demo-drafts";
import { DEMO_BRAND_KITS } from "./kits";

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
  Absolute image URLs, so the drafts still show their photos once they leave
  the browser (test sends and HTML export).
*/
export function buildDemoBrandDrafts(brand: DemoBrand, assetOrigin: string) {
  return buildDemoDrafts(brand, { assetOrigin });
}
