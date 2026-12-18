import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { colorDistance, hexToRgb, isAnimatedImage, measurePalette, paletteMatch } from "./image-palette";

async function twoTone(): Promise<Uint8Array> {
  const green = await sharp({ create: { width: 100, height: 300, channels: 3, background: "#1f3d2b" } }).png().toBuffer();
  return new Uint8Array(
    await sharp({ create: { width: 400, height: 300, channels: 3, background: "#ffd60a" } })
      .composite([{ input: green, left: 300, top: 0 }])
      .jpeg({ quality: 85 })
      .toBuffer(),
  );
}

async function animatedGif(): Promise<Uint8Array> {
  const frame = (r: number) => Buffer.alloc(20 * 20 * 3, r);
  const raw = Buffer.concat([frame(10), frame(200)]);
  return new Uint8Array(await sharp(raw, { raw: { width: 20, height: 40, channels: 3, pageHeight: 20 } }).gif().toBuffer());
}

describe("measurePalette", () => {
  it("finds the main colors with their share, biggest first", async () => {
    const palette = await measurePalette(await twoTone());
    expect(palette.length).toBeGreaterThanOrEqual(2);
    expect(colorDistance(palette[0]!.hex, "#ffd60a")).toBeLessThan(5);
    expect(palette[0]!.share).toBeCloseTo(0.75, 1);
    expect(colorDistance(palette[1]!.hex, "#1f3d2b")).toBeLessThan(5);
    expect(palette[1]!.share).toBeCloseTo(0.25, 1);
  });
});

describe("paletteMatch", () => {
  it("ranks an image by how much of it is close to the color", async () => {
    const palette = await measurePalette(await twoTone());
    const yellow = paletteMatch({ palette, hex: "#ffd000" });
    const green = paletteMatch({ palette, hex: "#1f3d2b" });
    const blue = paletteMatch({ palette, hex: "#1e40ff" });
    expect(yellow).toBeGreaterThan(green);
    expect(green).toBeGreaterThan(blue);
    expect(blue).toBe(0);
  });
});

describe("colorDistance", () => {
  it("follows the eye: near yellows are close, yellow and lime are not", () => {
    expect(colorDistance("#ffd60a", "#ffd20f")).toBeLessThan(3);
    expect(colorDistance("#ffd60a", "#d4e157")).toBeGreaterThan(15);
    expect(hexToRgb("nope")).toBeNull();
  });
});

describe("isAnimatedImage", () => {
  it("tells an animated GIF from a still one", async () => {
    expect(await isAnimatedImage(await animatedGif())).toBe(true);
    expect(await isAnimatedImage(await twoTone())).toBe(false);
  });
});
