import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { makeGif } from "./make-gif";

async function photo(color: string): Promise<Uint8Array> {
  const [width, height] = [800, 600];
  const dot = await sharp({ create: { width: 120, height: 120, channels: 3, background: "#ffffff" } }).png().toBuffer();
  return new Uint8Array(
    await sharp({ create: { width, height, channels: 3, background: color } })
      .composite([{ input: dot, left: 340, top: 240 }])
      .jpeg()
      .toBuffer(),
  );
}

describe("makeGif", () => {
  it("crossfades a slideshow that loops and opens on a full first photo", async () => {
    const gif = await makeGif({ sources: [await photo("#ffd60a"), await photo("#1f3d2b")], effect: "slideshow", width: 300 });
    expect([gif.width, gif.height]).toEqual([300, 225]);
    expect(gif.frameCount).toBe(12);
    const metadata = await sharp(gif.bytes, { pages: -1 }).metadata();
    expect(metadata.format).toBe("gif");
    expect(metadata.pages).toBe(12);
    expect(metadata.loop).toBe(0);
    expect(metadata.delay?.[0]).toBe(1600);
    const { dominant } = await sharp(gif.bytes).stats();
    expect(dominant.r).toBeGreaterThan(200);
    expect(dominant.b).toBeLessThan(80);
  });

  it("pushes in slowly on one photo at the asked proportion", async () => {
    const gif = await makeGif({ sources: [await photo("#d4e157")], effect: "zoom", width: 240, ratio: 1, holdMs: 1400 });
    expect([gif.width, gif.height]).toEqual([240, 240]);
    expect(gif.frameCount).toBe(14);
    expect(gif.bytes.byteLength).toBeLessThan(2_500_000);
  });

  it("refuses a slideshow of one photo", async () => {
    await expect(makeGif({ sources: [await photo("#ffffff")], effect: "slideshow", width: 200 })).rejects.toThrow(/two photos/);
  });
});
