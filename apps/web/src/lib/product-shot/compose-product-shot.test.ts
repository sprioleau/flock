import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { composeProductShot } from "./compose-product-shot";

/*
  A small synthetic "screenshot": a light app surface with a dark header bar
  and a colored button, so crops and placement are visible in the pixels.
*/
async function makeScreenshot({ width, height }: { width: number; height: number }): Promise<Uint8Array> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#f7f7f9"/><rect width="100%" height="${Math.round(height / 8)}" fill="#17171c"/><rect x="${Math.round(width * 0.7)}" y="${Math.round(height / 4)}" width="${Math.round(width / 6)}" height="${Math.round(height / 12)}" rx="8" fill="#5b4cf0"/></svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}

const PURPLE = [
  { hex: "#6d5efc", category: "primary" as const },
  { hex: "#22d3ee", category: "accent" as const },
];

describe("composeProductShot", () => {
  it("renders each hero size at its exact dimensions as a JPEG", async () => {
    const sourceBytes = await makeScreenshot({ width: 1440, height: 900 });
    for (const [sizeId, expected] of [
      ["wide", { width: 1200, height: 800 }],
      ["square", { width: 1200, height: 1200 }],
      ["portrait", { width: 1200, height: 1500 }],
    ] as const) {
      const shot = await composeProductShot({ sourceBytes, styleId: "bold-block", sizeId, colors: PURPLE });
      const metadata = await sharp(shot.bytes).metadata();
      expect(metadata.format).toBe("jpeg");
      expect({ width: metadata.width, height: metadata.height }).toEqual(expected);
      expect(shot).toMatchObject({ ...expected, mimeType: "image/jpeg", styleId: "bold-block" });
    }
  }, 30_000);

  it("is deterministic: the same input gives the same bytes", async () => {
    const sourceBytes = await makeScreenshot({ width: 1200, height: 760 });
    const first = await composeProductShot({ sourceBytes, styleId: "tilted-float", sizeId: "wide", colors: PURPLE });
    const second = await composeProductShot({ sourceBytes, styleId: "tilted-float", sizeId: "wide", colors: PURPLE });
    expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(true);
  }, 30_000);

  it("paints the ground with the brand and keeps the source pixels", async () => {
    const sourceBytes = await makeScreenshot({ width: 1440, height: 900 });
    const shot = await composeProductShot({ sourceBytes, styleId: "bold-block", sizeId: "wide", colors: PURPLE });
    const { data, info } = await sharp(shot.bytes).raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number): number[] => {
      const offset = (y * info.width + x) * info.channels;
      return [data[offset]!, data[offset + 1]!, data[offset + 2]!];
    };
    /*
      Bottom-left corner: the flat brand primary (#6d5efc, vivified) ground.
    */
    const [r, g, b] = pixel(10, 790);
    expect(b).toBeGreaterThan(200);
    expect(r).toBeGreaterThan(70);
    expect(g).toBeLessThan(120);
    /*
      Canvas center: the screenshot's light app surface.
    */
    const [cr, cg, cb] = pixel(450, 500);
    expect(Math.min(cr, cg, cb)).toBeGreaterThan(225);
  }, 30_000);

  it("falls back to the default style for an unknown or missing style", async () => {
    const sourceBytes = await makeScreenshot({ width: 800, height: 500 });
    const shot = await composeProductShot({ sourceBytes, styleId: null, sizeId: "wide", colors: [] });
    expect(shot.styleId).toBe("gradient-glow");
  }, 30_000);

  it("refuses bytes that are not an image", async () => {
    await expect(
      composeProductShot({ sourceBytes: new Uint8Array([1, 2, 3]), styleId: "bold-block", sizeId: "wide", colors: [] }),
    ).rejects.toThrow();
  });
});
