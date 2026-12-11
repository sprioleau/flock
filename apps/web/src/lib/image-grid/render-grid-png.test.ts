import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildGridFromPreset, findPresetById } from "./grid-model";
import { renderGridPng } from "./render-grid-png";

async function solid(color: { r: number; g: number; b: number }): Promise<Uint8Array> {
  const buffer = await sharp({ create: { width: 300, height: 200, channels: 3, background: color } }).jpeg().toBuffer();
  return new Uint8Array(buffer);
}

async function pixel({ png, x, y }: { png: Uint8Array; x: number; y: number }) {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return { r: data[offset]!, g: data[offset + 1]!, b: data[offset + 2]!, a: data[offset + 3]! };
}

const pair = () =>
  buildGridFromPreset(findPresetById("pair")!, [
    { url: "https://example.com/red.jpg", alt: "red" },
    { url: "https://example.com/blue.jpg", alt: "blue" },
  ]);

describe("renderGridPng", () => {
  it("draws at twice the email size with see-through lines", async () => {
    const grid = pair();
    const png = await renderGridPng({
      grid,
      style: { gap: 10, padding: 0, radius: 0, lineColor: null },
      width: 300,
      height: 100,
      photos: [
        { trackIndex: 0, cellIndex: 0, bytes: await solid({ r: 255, g: 0, b: 0 }) },
        { trackIndex: 1, cellIndex: 0, bytes: await solid({ r: 0, g: 0, b: 255 }) },
      ],
    });
    const metadata = await sharp(png).metadata();
    expect([metadata.width, metadata.height, metadata.format]).toEqual([600, 200, "png"]);
    expect((await pixel({ png, x: 300, y: 100 })).a).toBe(0);
    const left = await pixel({ png, x: 100, y: 100 });
    expect(left.r).toBeGreaterThan(240);
    expect(left.a).toBe(255);
    expect((await pixel({ png, x: 500, y: 100 })).b).toBeGreaterThan(240);
  });

  it("paints colored lines and rounds the corners into transparency", async () => {
    const grid = pair();
    const png = await renderGridPng({
      grid,
      style: { gap: 10, padding: 10, radius: 8, lineColor: "#00ff00" },
      width: 300,
      height: 100,
      photos: [
        { trackIndex: 0, cellIndex: 0, bytes: await solid({ r: 255, g: 0, b: 0 }) },
        { trackIndex: 1, cellIndex: 0, bytes: await solid({ r: 0, g: 0, b: 255 }) },
      ],
    });
    const line = await pixel({ png, x: 300, y: 100 });
    expect([line.g, line.a]).toEqual([255, 255]);
    expect((await pixel({ png, x: 0, y: 0 })).a).toBe(0);
  });

  it("leaves an empty cell transparent", async () => {
    const grid = pair();
    const png = await renderGridPng({
      grid,
      style: { gap: 0, padding: 0, radius: 0, lineColor: null },
      width: 300,
      height: 100,
      photos: [{ trackIndex: 0, cellIndex: 0, bytes: await solid({ r: 255, g: 0, b: 0 }) }],
    });
    expect((await pixel({ png, x: 500, y: 100 })).a).toBe(0);
  });
});
