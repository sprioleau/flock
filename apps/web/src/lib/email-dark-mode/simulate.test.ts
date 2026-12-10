import { describe, expect, it } from "vitest";
import { getContrastRatio, getPerceptualLightness, parseCssColor, type RgbaColor } from "./color";
import {
  disableAuthoredDarkStyles,
  enableAuthoredDarkStyles,
  hasAuthoredDarkStyles,
  transformBackground,
  transformText,
} from "./simulate";

function color(value: string): RgbaColor {
  const parsed = parseCssColor(value);
  if (parsed === null) {
    throw new Error(`Unparseable test color ${value}`);
  }
  return parsed;
}

function getHueDegrees({ r, g, b }: RgbaColor): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) {
    return 0;
  }
  const raw =
    max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return (raw * 60 + 360) % 360;
}

describe("parseCssColor", () => {
  it("reads the forms computed styles and email attributes use", () => {
    expect(parseCssColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseCssColor("#0F5132")).toEqual({ r: 15, g: 81, b: 50, a: 1 });
    expect(parseCssColor("rgb(10, 20, 30)")).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(parseCssColor("rgba(0, 0, 0, 0)")?.a).toBe(0);
    expect(parseCssColor("rgb(10 20 30 / 50%)")).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
  });

  it("returns null for values it cannot read so they are left alone", () => {
    expect(parseCssColor("linear-gradient(red, blue)")).toBeNull();
    expect(parseCssColor(null)).toBeNull();
  });
});

describe("partial invert (Gmail Android, Outlook)", () => {
  it("turns a white background dark", () => {
    const next = transformBackground(color("#ffffff"), "partial-invert");
    expect(next).not.toBeNull();
    expect(getPerceptualLightness(next as RgbaColor)).toBeLessThan(0.3);
  });

  it("leaves dark bands and mid-tone brand buttons untouched", () => {
    expect(transformBackground(color("#0f3d2e"), "partial-invert")).toBeNull();
    expect(transformBackground(color("#2563eb"), "partial-invert")).toBeNull();
  });

  it("keeps the hue of a light tinted panel", () => {
    const mint = color("#dff3e8");
    const next = transformBackground(mint, "partial-invert") as RgbaColor;
    expect(Math.abs(getHueDegrees(next) - getHueDegrees(mint))).toBeLessThan(20);
  });

  it("lightens dark text that would vanish on the darkened background", () => {
    const background = transformBackground(color("#ffffff"), "partial-invert") as RgbaColor;
    const next = transformText({ color: color("#111111"), background, behavior: "partial-invert" });
    expect(next).not.toBeNull();
    expect(getContrastRatio(next as RgbaColor, background)).toBeGreaterThan(4.5);
  });

  it("keeps white text on a dark band as is", () => {
    expect(
      transformText({
        color: color("#ffffff"),
        background: color("#0f3d2e"),
        behavior: "partial-invert",
      }),
    ).toBeNull();
  });
});

describe("full invert (Gmail iPhone, Outlook Windows)", () => {
  it("flips dark bands light, which partial invert never does", () => {
    const next = transformBackground(color("#0f3d2e"), "full-invert") as RgbaColor;
    expect(getPerceptualLightness(next)).toBeGreaterThan(0.6);
  });

  it("turns white text on that band dark so it still reads", () => {
    const background = transformBackground(color("#0f3d2e"), "full-invert") as RgbaColor;
    const text = transformText({
      color: color("#ffffff"),
      background,
      behavior: "full-invert",
    }) as RgbaColor;
    expect(getContrastRatio(text, background)).toBeGreaterThan(4.5);
  });

  it("takes white to near black", () => {
    const next = transformBackground(color("#ffffff"), "full-invert") as RgbaColor;
    expect(getPerceptualLightness(next)).toBeLessThan(0.2);
  });
});

describe("Apple Mail", () => {
  it("changes nothing on its own", () => {
    expect(transformBackground(color("#ffffff"), "authored-only")).toBeNull();
    expect(
      transformText({
        color: color("#111111"),
        background: color("#ffffff"),
        behavior: "authored-only",
      }),
    ).toBeNull();
  });

  it("switches on an email's own dark mode rules", () => {
    const html =
      "<style>@media (prefers-color-scheme: dark) { .card { background: #000 } }</style>";
    expect(hasAuthoredDarkStyles(html)).toBe(true);
    expect(enableAuthoredDarkStyles(html)).toContain("@media all { .card");
    expect(hasAuthoredDarkStyles("<style>.card { color: red }</style>")).toBe(false);
  });

  it("keeps light frames light even when the viewer's system is in dark mode", () => {
    const html =
      "<html><head><style>@media (prefers-color-scheme: dark) { .card { background: #000 } }</style></head><body></body></html>";
    const pinned = disableAuthoredDarkStyles(html);
    expect(pinned).toContain("@media not all { .card");
    expect(pinned).toContain("color-scheme:light only");
    expect(hasAuthoredDarkStyles(pinned)).toBe(false);
  });
});
