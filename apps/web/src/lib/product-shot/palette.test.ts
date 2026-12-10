import { describe, expect, it } from "vitest";
import { getChroma, getRelativeLuminance } from "@/lib/brand-kit-extraction/color-utils";
import { deriveProductShotPalette, FALLBACK_PRODUCT_SHOT_PRIMARY, hexToHsl, hslToHex } from "./palette";

describe("deriveProductShotPalette", () => {
  it("uses the authored roles in order: primary, then a distinct secondary and accent", () => {
    const palette = deriveProductShotPalette([
      { hex: "#a78bfa", category: "secondary" },
      { hex: "#22d3ee", category: "accent" },
      { hex: "#6d5efc", category: "primary", orderIndex: 0 },
      { hex: "#ff0000", category: "primary", orderIndex: 1 },
    ]);
    expect(palette.primary).toBe("#6d5efc");
    expect(palette.accent).toBe("#22d3ee");
    expect(palette.secondary).not.toBe(palette.primary);
  });

  it("lets the most colorful swatch lead when the authored primary is a neutral", () => {
    const palette = deriveProductShotPalette([
      { hex: "#111111", category: "primary" },
      { hex: "#f2f2f2", category: "secondary" },
      { hex: "#e4572e", category: "accent" },
    ]);
    expect(hexToHsl(palette.primary)!.h).toBeCloseTo(hexToHsl("#e4572e")!.h, 0);
    expect(getChroma(palette.primary)!).toBeGreaterThan(0.3);
  });

  it("falls back to Flock violet with no usable colors, and derives a harmonious secondary and accent", () => {
    const palette = deriveProductShotPalette([{ hex: "not-a-color", category: "primary" }]);
    expect(palette.primary).toBe(FALLBACK_PRODUCT_SHOT_PRIMARY);
    expect(palette.secondary).not.toBe(palette.primary);
    expect(palette.accent).not.toBe(palette.primary);
  });

  it("derives a dark deep, a pale tint and a near-black ink from the primary", () => {
    const palette = deriveProductShotPalette([{ hex: "#c2410c", category: "primary" }]);
    expect(getRelativeLuminance(palette.deep)!).toBeLessThan(0.05);
    expect(getRelativeLuminance(palette.tint)!).toBeGreaterThan(0.75);
    expect(getRelativeLuminance(palette.ink)!).toBeLessThan(0.02);
  });

  it("vivifies a pale brand color so gradients keep their energy", () => {
    const palette = deriveProductShotPalette([{ hex: "#f5f0ff", category: "primary" }]);
    expect(hexToHsl(palette.primary)!.l).toBeLessThanOrEqual(0.7);
  });

  it("is a pure function of its input", () => {
    const colors = [{ hex: "#0ea5e9", category: "primary" as const }];
    expect(deriveProductShotPalette(colors)).toEqual(deriveProductShotPalette(colors));
  });
});

describe("hsl round trip", () => {
  it("returns the same color within rounding", () => {
    for (const hex of ["#6d5efc", "#c2410c", "#22d3ee", "#000000", "#ffffff"]) {
      expect(hslToHex(hexToHsl(hex)!)).toBe(hex);
    }
  });
});
