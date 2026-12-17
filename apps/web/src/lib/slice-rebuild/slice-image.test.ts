import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { cutSlice, renderGridPreview, sampleEdgeColor } from "./slice-image";

/*
  A synthetic slice: a 1200x400 yellow band (a 2x export) with a dark
  photo-like rectangle in the middle, as a JPEG like the real ones.
*/
async function slice(): Promise<Uint8Array> {
  const photo = await sharp({ create: { width: 400, height: 200, channels: 3, background: "#2b3a1f" } }).png().toBuffer();
  const output = await sharp({ create: { width: 1200, height: 400, channels: 3, background: "#ffd60a" } })
    .composite([{ input: photo, left: 400, top: 100 }])
    .jpeg({ quality: 80 })
    .toBuffer();
  return new Uint8Array(output);
}

function distance(a: string, b: string): number {
  const channels = (hex: string) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  const [x, y] = [channels(a), channels(b)];
  return Math.max(...x.map((value, index) => Math.abs(value - y[index]!)));
}

describe("sampleEdgeColor", () => {
  it("reads the band color from the slice edges, ignoring the photo in the middle", async () => {
    const color = await sampleEdgeColor(await slice());
    expect(color).not.toBeNull();
    expect(distance(color!, "#ffd60a")).toBeLessThan(10);
  });
});

describe("renderGridPreview", () => {
  it("draws the slice at 600px wide keeping its proportion and reports its natural size", async () => {
    const preview = await renderGridPreview(await slice());
    expect(preview).toMatchObject({ widthPx: 600, heightPx: 200, naturalWidth: 1200, naturalHeight: 400, mimeType: "image/jpeg" });
    const decoded = await sharp(Buffer.from(preview.base64, "base64")).metadata();
    expect([decoded.width, decoded.height]).toEqual([600, 200]);
  });
});

describe("cutSlice", () => {
  it("cuts the rectangle out at full resolution", async () => {
    const cut = await cutSlice({ bytes: await slice(), box: { x: 1 / 3, y: 0.25, width: 1 / 3, height: 0.5 }, format: "jpeg" });
    expect([cut.width, cut.height]).toEqual([400, 200]);
    expect(cut.contentType).toBe("image/jpeg");
    const { dominant } = await sharp(cut.bytes).stats();
    expect(dominant.r).toBeLessThan(80);
  });

  it("keeps art as PNG and clamps a box at the slice edge", async () => {
    const cut = await cutSlice({ bytes: await slice(), box: { x: 0.9, y: 0.9, width: 0.1, height: 0.1 }, format: "png" });
    expect(cut.contentType).toBe("image/png");
    expect([cut.width, cut.height]).toEqual([120, 40]);
  });
});
