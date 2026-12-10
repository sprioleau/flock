import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { transformImage } from "./transform-image";

/*
  Three vertical bands (red, green, blue) so a crop's position shows in the
  colors it keeps.
*/
async function createBandedImage({ width, height }: { width: number; height: number }): Promise<Uint8Array> {
  const bandWidth = Math.floor(width / 3);
  const band = async (background: string) =>
    sharp({ create: { width: bandWidth, height, channels: 3, background } }).png().toBuffer();
  const buffer = await sharp({ create: { width, height, channels: 3, background: "#ff0000" } })
    .composite([
      { input: await band("#00ff00"), left: bandWidth, top: 0 },
      { input: await band("#0000ff"), left: bandWidth * 2, top: 0 },
    ])
    .png()
    .toBuffer();
  return new Uint8Array(buffer);
}

async function getPixel(bytes: Uint8Array, { x, y }: { x: number; y: number }): Promise<[number, number, number]> {
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0];
}

describe("transformImage", () => {
  it("the 1:1 preset keeps the centered square of a landscape image", async () => {
    const result = await transformImage({
      bytes: await createBandedImage({ width: 300, height: 100 }),
      contentType: "image/png",
      transform: { kind: "preset", preset: "1:1" },
      outputWidth: 1200,
    });
    expect({ width: result.width, height: result.height }).toEqual({ width: 100, height: 100 });
    const [red, green] = await getPixel(result.bytes, { x: 50, y: 50 });
    expect(green).toBeGreaterThan(200);
    expect(red).toBeLessThan(50);
  });

  it("the 16:9 preset trims the top and bottom of a portrait image", async () => {
    const result = await transformImage({
      bytes: await createBandedImage({ width: 300, height: 600 }),
      contentType: "image/png",
      transform: { kind: "preset", preset: "16:9" },
      outputWidth: 1200,
    });
    expect(result.width).toBe(300);
    expect(result.height).toBe(169);
  });

  it("a preset with a focal point keeps a portrait's upper part instead of its middle", async () => {
    /*
      300x600, red over green over blue in 200px bands. A 4:3 window is
      225px tall: centred it would reach into the blue; at the default
      focal point it runs from 67px to 292px, red at the top, green below.
    */
    const bytes = new Uint8Array(
      await sharp(await createBandedImage({ width: 600, height: 300 }))
        .rotate(90)
        .png()
        .toBuffer(),
    );
    const result = await transformImage({
      bytes,
      contentType: "image/png",
      transform: { kind: "preset", preset: "4:3", focalPoint: { x: 0.5, y: 0.3 } },
      outputWidth: 1200,
    });
    expect({ width: result.width, height: result.height }).toEqual({ width: 300, height: 225 });
    const [topRed] = await getPixel(result.bytes, { x: 150, y: 2 });
    const [, bottomGreen, bottomBlue] = await getPixel(result.bytes, { x: 150, y: 222 });
    expect(topRed).toBeGreaterThan(200);
    expect(bottomGreen).toBeGreaterThan(200);
    expect(bottomBlue).toBeLessThan(50);
  });

  it("a ratio crop slides to the focal point and stops at the image's edge", async () => {
    const result = await transformImage({
      bytes: await createBandedImage({ width: 300, height: 100 }),
      contentType: "image/png",
      transform: { kind: "ratio", ratio: 1, focalPoint: { x: 1, y: 0.5 } },
      outputWidth: 1200,
    });
    expect({ width: result.width, height: result.height }).toEqual({ width: 100, height: 100 });
    const [red, green, blue] = await getPixel(result.bytes, { x: 50, y: 50 });
    expect(blue).toBeGreaterThan(200);
    expect(red + green).toBeLessThan(50);
  });

  it("shrinks to the output width but never enlarges", async () => {
    const bytes = await createBandedImage({ width: 300, height: 100 });
    const shrunk = await transformImage({
      bytes,
      contentType: "image/png",
      transform: { kind: "crop", x: 0, y: 0, width: 1, height: 1 },
      outputWidth: 150,
    });
    expect({ width: shrunk.width, height: shrunk.height }).toEqual({ width: 150, height: 50 });
    const kept = await transformImage({
      bytes,
      contentType: "image/png",
      transform: { kind: "crop", x: 0, y: 0, width: 1, height: 1 },
      outputWidth: 1200,
    });
    expect(kept.width).toBe(300);
  });

  it("crops the photo as it looks, applying EXIF rotation first", async () => {
    /*
      Stored 300x100 with orientation 6 (rotate 90° clockwise): upright it
      is 100x300 with red on top and blue at the bottom.
    */
    const rotated = new Uint8Array(
      await sharp(await createBandedImage({ width: 300, height: 100 }))
        .jpeg()
        .withMetadata({ orientation: 6 })
        .toBuffer(),
    );
    const result = await transformImage({
      bytes: rotated,
      contentType: "image/jpeg",
      transform: { kind: "crop", x: 0, y: 2 / 3, width: 1, height: 1 / 3 },
      outputWidth: 1200,
    });
    expect({ width: result.width, height: result.height }).toEqual({ width: 100, height: 100 });
    const [red, , blue] = await getPixel(result.bytes, { x: 50, y: 50 });
    expect(blue).toBeGreaterThan(200);
    expect(red).toBeLessThan(50);
  });

  it("returns identical bytes for identical requests", async () => {
    const bytes = await createBandedImage({ width: 300, height: 200 });
    const request = { bytes, contentType: "image/jpeg", transform: { kind: "preset", preset: "4:5" } as const, outputWidth: 120 };
    const first = await transformImage(request);
    const second = await transformImage(request);
    expect(Buffer.from(second.bytes).equals(Buffer.from(first.bytes))).toBe(true);
  });
});
