import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { colorDistance } from "@/lib/image-regions/image-palette";
import { matchBackground } from "./match-background";

/*
  Generated lettering as it comes back: a warmer yellow panel with a soft
  vignette and white letters with a dark outline in the middle.
*/
async function letteringPanel(): Promise<Uint8Array> {
  const width = 300;
  const height = 150;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = (x - width / 2) / (width / 2);
      const dy = (y - height / 2) / (height / 2);
      const shade = Math.round(18 * Math.min(1, dx * dx + dy * dy));
      const offset = (y * width + x) * 3;
      pixels[offset] = 250 - shade;
      pixels[offset + 1] = 200 - shade;
      pixels[offset + 2] = 20;
    }
  }
  const letters = await sharp({ create: { width: 120, height: 50, channels: 3, background: "#ffffff" } })
    .extend({ top: 3, bottom: 3, left: 3, right: 3, background: "#3c422e" })
    .png()
    .toBuffer();
  return new Uint8Array(
    await sharp(pixels, { raw: { width, height, channels: 3 } })
      .composite([{ input: letters, left: 87, top: 47 }])
      .png()
      .toBuffer(),
  );
}

async function pixel(bytes: Uint8Array, [x, y]: [number, number]): Promise<string> {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return `#${[data[offset]!, data[offset + 1]!, data[offset + 2]!].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

describe("matchBackground", () => {
  it("turns the panel and its vignette into the band color and leaves the lettering alone", async () => {
    const matched = await matchBackground({ bytes: await letteringPanel(), color: "#ffd60a" });
    expect(await pixel(matched.bytes, [2, 2])).toBe("#ffd60a");
    expect(await pixel(matched.bytes, [150, 20])).toBe("#ffd60a");
    expect(await pixel(matched.bytes, [296, 140])).toBe("#ffd60a");
    expect(colorDistance(await pixel(matched.bytes, [150, 75]), "#ffffff")).toBeLessThan(3);
    expect(colorDistance(await pixel(matched.bytes, [88, 48]), "#3c422e")).toBeLessThan(3);
    expect(matched.replacedShare).toBeGreaterThan(0.8);
    expect(matched.replacedShare).toBeLessThan(0.95);
  });

  it("refuses a color that is not hex", async () => {
    await expect(matchBackground({ bytes: await letteringPanel(), color: "yellow" })).rejects.toThrow(/hex/);
  });
});
