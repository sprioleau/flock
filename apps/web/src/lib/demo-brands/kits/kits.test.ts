import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { globalStylesSchema } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import {
  buildSaveBrandKitPayload,
  getBrandKitValidationErrors,
  type BrandKit,
  type SaveBrandKitPayload,
} from "@/lib/brand-kit";
import { buildDemoBrandKitForOrigin, DEMO_BRAND_KITS } from "./index";

const PUBLIC_DIR = path.resolve(__dirname, "../../../../public");
const MAX_IMAGE_BYTES = 400 * 1024;

/*
  Mirrors assertBrandKitIsValid in convex/brandKits.ts (not exported): the
  strict per-variation globals Zod pass, then the shared contract checker
  (completeness, WCAG-AA contrast, colors, tone, design docs, source images).
*/
function getSaveContractErrors(payload: SaveBrandKitPayload): string[] {
  const errors: string[] = [];
  for (const variation of payload.variations) {
    const parsed = globalStylesSchema.safeParse(variation.globals);
    if (!parsed.success) {
      errors.push(`${variation.id}: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
    }
  }
  errors.push(...getBrandKitValidationErrors(payload as BrandKit));
  return errors;
}

function toPublicFilePath(src: string): string {
  return path.join(PUBLIC_DIR, src);
}

describe.each(DEMO_BRAND_KITS)("demo brand $slug", (brand) => {
  it("passes the saveBrandKit contract as shipped", () => {
    expect(getSaveContractErrors(buildSaveBrandKitPayload(brand.kit))).toEqual([]);
  });

  it("passes the saveBrandKit contract once projected onto a serving origin", () => {
    const kit = buildDemoBrandKitForOrigin({ brand, origin: "https://demo.example.com" });
    expect(kit.sourceImages?.length).toBeGreaterThan(0);
    expect(getSaveContractErrors(buildSaveBrandKitPayload(kit))).toEqual([]);
  });

  it("is a real scraped kit, not the starter kit", () => {
    expect(brand.kit.isStarterKit).toBe(false);
    expect(brand.kit.sourceUrl).toMatch(/^https:\/\//);
    expect(brand.kit.colors?.length).toBeGreaterThan(0);
  });

  it("references only local asset files that exist", () => {
    const assetUrls = [brand.kit.logoUrl, brand.kit.faviconUrl, brand.kit.socialImageUrl];
    for (const url of assetUrls) {
      expect(url).toMatch(new RegExp(`^/demo-brands/${brand.slug}/`));
      expect(existsSync(toPublicFilePath(url as string)), url).toBe(true);
    }
  });

  it("ships at least four large, reasonably sized local images with copy hooks", () => {
    expect(brand.images.length).toBeGreaterThanOrEqual(4);
    for (const image of brand.images) {
      expect(image.src).toMatch(new RegExp(`^/demo-brands/${brand.slug}/`));
      const filePath = toPublicFilePath(image.src);
      expect(existsSync(filePath), image.src).toBe(true);
      expect(statSync(filePath).size, image.src).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
      expect(Math.max(image.width, image.height), image.src).toBeGreaterThanOrEqual(800);
      expect(image.alt.trim().length).toBeGreaterThan(0);
    }
    expect(brand.tagline.trim().length).toBeGreaterThan(0);
    expect(brand.products.length).toBeGreaterThanOrEqual(3);
  });
});
