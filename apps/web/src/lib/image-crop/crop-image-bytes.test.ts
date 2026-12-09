import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { cropImageBytes } from "./crop-image-bytes";

/*
  A 200x100 image: left half red, right half blue.
*/
async function createSplitImage(format: "png" | "jpeg"): Promise<Uint8Array> {
  const half = { width: 100, height: 100, channels: 3 as const };
  const buffer = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#ff0000" } })
    .composite([
      {
        input: await sharp({ create: { ...half, background: "#0000ff" } }).png().toBuffer(),
        left: 100,
        top: 0,
      },
    ])
    [format]()
    .toBuffer();
  return new Uint8Array(buffer);
}

async function getCenterColor(bytes: Uint8Array): Promise<{ r: number; b: number }> {
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  const offset = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
  return { r: data[offset] ?? 0, b: data[offset + 2] ?? 0 };
}

describe("cropImageBytes", () => {
  it("cuts exactly the requested region out of the image", async () => {
    const cropped = await cropImageBytes({
      bytes: await createSplitImage("png"),
      contentType: "image/png",
      fractions: { x: 0.5, y: 0, width: 0.5, height: 1 },
    });
    expect({ width: cropped.width, height: cropped.height }).toEqual({ width: 100, height: 100 });
    const color = await getCenterColor(cropped.bytes);
    expect(color.b).toBeGreaterThan(200);
    expect(color.r).toBeLessThan(50);
  });

  it("keeps a JPEG a JPEG", async () => {
    const cropped = await cropImageBytes({
      bytes: await createSplitImage("jpeg"),
      contentType: "image/jpeg",
      fractions: { x: 0, y: 0, width: 0.25, height: 0.5 },
    });
    expect(cropped.contentType).toBe("image/jpeg");
    expect((await sharp(cropped.bytes).metadata()).format).toBe("jpeg");
    expect({ width: cropped.width, height: cropped.height }).toEqual({ width: 50, height: 50 });
  });

  it("crops the upright image when the file carries an EXIF rotation", async () => {
    /*
      Stored as 100x200 with orientation 6 (rotate 90 clockwise to view), so
      it looks 200 wide by 100 tall, like the crop tool showed it.
    */
    const rotatedStored = await sharp(await createSplitImage("png"))
      .rotate(-90)
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const cropped = await cropImageBytes({
      bytes: new Uint8Array(rotatedStored),
      contentType: "image/jpeg",
      fractions: { x: 0.5, y: 0, width: 0.5, height: 1 },
    });
    expect({ width: cropped.width, height: cropped.height }).toEqual({ width: 100, height: 100 });
    expect((await getCenterColor(cropped.bytes)).b).toBeGreaterThan(200);
  });
});
