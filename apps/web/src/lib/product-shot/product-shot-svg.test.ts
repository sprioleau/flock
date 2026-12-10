import { describe, expect, it } from "vitest";
import { deriveProductShotPalette } from "./palette";
import { getProductShotPreset, PRODUCT_SHOT_PRESETS, PRODUCT_SHOT_SIZES } from "./presets";
import { buildProductShotSvg, computeProductShotLayout, MIN_VISIBLE_SOURCE_FRACTION } from "./product-shot-svg";

const palette = deriveProductShotPalette([{ hex: "#6d5efc", category: "primary" }]);
const SCREENSHOT = { width: 2880, height: 1720 };

describe("computeProductShotLayout", () => {
  it("keeps the source aspect ratio for every preset and size", () => {
    for (const preset of PRODUCT_SHOT_PRESETS) {
      for (const canvas of Object.values(PRODUCT_SHOT_SIZES)) {
        for (const source of [SCREENSHOT, { width: 800, height: 2400 }, { width: 1000, height: 1000 }]) {
          const layout = computeProductShotLayout({ preset, canvas, source });
          expect(layout.fullImage.width / layout.fullImage.height).toBeCloseTo(source.width / source.height, 1);
          expect(layout.image.width).toBeLessThanOrEqual(layout.fullImage.width);
          expect(layout.image.height).toBeLessThanOrEqual(layout.fullImage.height);
          expect(layout.sourceCrop.height / source.height).toBeGreaterThanOrEqual(MIN_VISIBLE_SOURCE_FRACTION - 0.01);
          expect(layout.image.x).toBeGreaterThanOrEqual(0);
          expect(layout.image.y).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it("centers a floating shot inside the padding", () => {
    const preset = getProductShotPreset("soft-mesh");
    const layout = computeProductShotLayout({ preset, canvas: PRODUCT_SHOT_SIZES.wide, source: SCREENSHOT });
    const pad = 1200 * preset.paddingRatio;
    expect(layout.frame.x).toBeGreaterThanOrEqual(pad - 1);
    expect(layout.frame.x + layout.frame.width).toBeLessThanOrEqual(1200 - pad + 1);
    expect(Math.abs(layout.frame.y - (800 - layout.frame.y - layout.frame.height))).toBeLessThanOrEqual(2);
  });

  it("rises from the bottom edge for the bottom-anchored glow style", () => {
    const layout = computeProductShotLayout({
      preset: getProductShotPreset("gradient-glow"),
      canvas: PRODUCT_SHOT_SIZES.wide,
      source: SCREENSHOT,
    });
    expect(layout.frame.y + layout.frame.height).toBeGreaterThan(800);
  });

  it("crops a tall page from the top instead of shrinking it to a sliver", () => {
    const layout = computeProductShotLayout({
      preset: getProductShotPreset("bold-block"),
      canvas: PRODUCT_SHOT_SIZES.wide,
      source: { width: 1440, height: 1800 },
    });
    expect(layout.sourceCrop.y).toBe(0);
    expect(layout.sourceCrop.height).toBeLessThan(1800);
  });

  it("runs a wide screenshot off the edge of a tall canvas for corner-bleed styles", () => {
    const layout = computeProductShotLayout({
      preset: getProductShotPreset("tilted-float"),
      canvas: PRODUCT_SHOT_SIZES.portrait,
      source: SCREENSHOT,
    });
    expect(layout.frame.x + layout.frame.width).toBeGreaterThan(1200);
    expect(layout.sourceCrop.width).toBeLessThan(SCREENSHOT.width);
  });
});

describe("buildProductShotSvg", () => {
  const preset = getProductShotPreset("gradient-glow");
  const layout = computeProductShotLayout({ preset, canvas: PRODUCT_SHOT_SIZES.wide, source: SCREENSHOT });

  it("is deterministic", () => {
    const input = { preset, palette, layout, sourceHref: "https://example.com/a.png", isSourceCropped: false };
    expect(buildProductShotSvg(input)).toBe(buildProductShotSvg(input));
  });

  it("paints with the brand palette and escapes the source URL", () => {
    const svg = buildProductShotSvg({
      preset,
      palette,
      layout,
      sourceHref: 'https://example.com/a.png?x="><script>alert(1)</script>&y=1',
      isSourceCropped: false,
    });
    expect(svg).toContain(palette.deep);
    expect(svg).toContain(palette.primary);
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&quot;&gt;&lt;script&gt;");
  });

  it("namespaces every id so several previews can share a page", () => {
    const svg = buildProductShotSvg({
      preset,
      palette,
      layout,
      sourceHref: "https://example.com/a.png",
      isSourceCropped: false,
      idPrefix: "a:b",
    });
    const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    expect(ids.length).toBeGreaterThan(3);
    expect(ids.every((id) => id!.startsWith("ab-"))).toBe(true);
  });

  it("draws the full source in the browser and the pre-cropped part on the server", () => {
    const browser = buildProductShotSvg({ preset, palette, layout, sourceHref: "u", isSourceCropped: false });
    const server = buildProductShotSvg({ preset, palette, layout, sourceHref: "u", isSourceCropped: true });
    expect(browser).toContain(`height="${layout.fullImage.height}"`);
    expect(server).toContain(`width="${layout.image.width}" height="${layout.image.height}" preserveAspectRatio="none"`);
  });
});
