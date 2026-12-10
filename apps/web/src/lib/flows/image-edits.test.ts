import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { composeImage, fetchSourceImage, placeLogo, resizeImage, resolveTextColor, trimComposeText } from "./image-edits";

/*
  A picture whose left half is red and right half blue, so a crop's focus
  shows in the pixels it keeps.
*/
async function splitImage({ width, height }: { width: number; height: number }): Promise<Buffer> {
  const half = await sharp({ create: { width: width / 2, height, channels: 3, background: "#0000ff" } }).png().toBuffer();
  return await sharp({ create: { width, height, channels: 3, background: "#ff0000" } })
    .composite([{ input: half, left: width / 2, top: 0 }])
    .png()
    .toBuffer();
}

async function pixelAt({ image, x, y }: { image: Buffer; x: number; y: number }): Promise<number[]> {
  const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0];
}

describe("resizeImage", () => {
  it("crops to the preset's exact size, keeping the chosen side", async () => {
    const image = await splitImage({ width: 2000, height: 600 });
    const left = await resizeImage({ image, preset: "square", focus: "left" });
    const right = await resizeImage({ image, preset: "square", focus: "right" });
    expect(await sharp(left).metadata()).toMatchObject({ width: 1080, height: 1080 });
    expect(await pixelAt({ image: left, x: 540, y: 540 })).toEqual([255, 0, 0]);
    expect(await pixelAt({ image: right, x: 540, y: 540 })).toEqual([0, 0, 255]);
  });
});

describe("placeLogo", () => {
  it("keeps a wide logo inside a fifth of the width, inset from the chosen corner", () => {
    const place = placeLogo({ canvas: { width: 1200, height: 600 }, logo: { width: 1000, height: 200 }, corner: "bottom-right" });
    expect(place.width).toBeLessThanOrEqual(240);
    expect(place.left + place.width).toBe(1200 - 36);
    expect(place.top + place.height).toBe(600 - 36);
  });

  it("sizes the logo to a percent of the width, enlarging a small one, and insets it by the offsets", () => {
    const place = placeLogo({
      canvas: { width: 1000, height: 800 },
      logo: { width: 100, height: 50 },
      corner: "top-right",
      size: 40,
      offsetX: 10,
      offsetY: 0,
    });
    expect(place.width).toBe(400);
    expect(place.height).toBe(200);
    expect(place.left).toBe(1000 - 80 - 400);
    expect(place.top).toBe(0);
  });

  it("never lets the logo leave the image", () => {
    const place = placeLogo({
      canvas: { width: 400, height: 400 },
      logo: { width: 100, height: 100 },
      corner: "bottom-left",
      size: 60,
      offsetX: 45,
      offsetY: 45,
    });
    expect(place.left + place.width).toBeLessThanOrEqual(400);
    expect(place.top).toBeGreaterThanOrEqual(0);
  });
});

describe("resolveTextColor", () => {
  it("uses the brand's primary color, and white when the kit has none", () => {
    expect(
      resolveTextColor({ textColor: "brand", brandColors: [{ hex: "#123456", category: "accent" }, { hex: "#ff6600", category: "primary" }] }),
    ).toBe("#ff6600");
    expect(resolveTextColor({ textColor: "brand", brandColors: [] })).toBe("#ffffff");
  });
});

describe("trimComposeText", () => {
  it("flattens line breaks and caps long copy with an ellipsis", () => {
    expect(trimComposeText("Fresh\n\nroast")).toBe("Fresh roast");
    expect(trimComposeText("a".repeat(200))).toHaveLength(120);
  });
});

describe("composeImage", () => {
  it("puts the logo in its corner and skips the text layer when there is no copy", async () => {
    const image = await sharp({ create: { width: 1200, height: 600, channels: 3, background: "#000000" } }).png().toBuffer();
    const logo = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#00ff00" } }).png().toBuffer();
    let overlayCalls = 0;
    const result = await composeImage({
      image,
      logo,
      text: null,
      data: { logoCorner: "top-right" },
      textColor: "#ffffff",
      renderTextOverlay: async () => {
        overlayCalls += 1;
        return image;
      },
    });
    expect(overlayCalls).toBe(0);
    expect(await pixelAt({ image: result, x: 1200 - 36 - 10, y: 36 + 10 })).toEqual([0, 255, 0]);
    expect(await pixelAt({ image: result, x: 36 + 10, y: 36 + 10 })).toEqual([0, 0, 0]);
  });
});

describe("fetchSourceImage", () => {
  it("refuses links that aren't https", async () => {
    await expect(fetchSourceImage({ url: "http://localhost:3000/secret.png" })).rejects.toThrow("https");
  });
});
