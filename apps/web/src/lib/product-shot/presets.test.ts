import { PRODUCT_SHOT_STYLE_IDS } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { deriveProductShotPalette } from "./palette";
import {
  DEFAULT_PRODUCT_SHOT_STYLE_ID,
  getProductShotPreset,
  isProductShotStyleId,
  PRODUCT_SHOT_PRESETS,
  PRODUCT_SHOT_SIZES,
  resolveProductShotColor,
} from "./presets";

describe("product shot presets", () => {
  it("has exactly one preset per style id the agent can name", () => {
    expect(PRODUCT_SHOT_PRESETS.map((preset) => preset.id)).toEqual([...PRODUCT_SHOT_STYLE_IDS]);
  });

  it("keeps every preset within sane, designable bounds", () => {
    for (const preset of PRODUCT_SHOT_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.description.endsWith(".")).toBe(true);
      expect(preset.paddingRatio).toBeGreaterThan(0.04);
      expect(preset.paddingRatio).toBeLessThan(0.2);
      expect(Math.abs(preset.tiltDeg)).toBeLessThanOrEqual(8);
      expect(preset.grain).toBeLessThanOrEqual(0.1);
      for (const glow of preset.glows) {
        expect(glow.opacity).toBeGreaterThan(0);
        expect(glow.opacity).toBeLessThanOrEqual(1);
      }
    }
  });

  it("resolves every color role a preset uses to a hex color of the brand palette", () => {
    const palette = deriveProductShotPalette([{ hex: "#6d5efc", category: "primary" }]);
    for (const preset of PRODUCT_SHOT_PRESETS) {
      const roles = [
        ...(preset.background.kind === "flat"
          ? [preset.background.color]
          : [preset.background.from, preset.background.to]),
        ...preset.glows.map((glow) => glow.color),
        preset.shadow.color,
      ];
      for (const role of roles) {
        expect(resolveProductShotColor(role, palette)).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it("falls back to the default style for unknown ids", () => {
    expect(getProductShotPreset("neon-dream").id).toBe(DEFAULT_PRODUCT_SHOT_STYLE_ID);
    expect(getProductShotPreset(undefined).id).toBe(DEFAULT_PRODUCT_SHOT_STYLE_ID);
    expect(isProductShotStyleId("bold-block")).toBe(true);
    expect(isProductShotStyleId("neon-dream")).toBe(false);
  });

  it("renders the three hero sizes at 2x an email column", () => {
    expect(PRODUCT_SHOT_SIZES.wide).toMatchObject({ width: 1200, height: 800 });
    expect(PRODUCT_SHOT_SIZES.square).toMatchObject({ width: 1200, height: 1200 });
    expect(PRODUCT_SHOT_SIZES.portrait).toMatchObject({ width: 1200, height: 1500 });
  });
});
