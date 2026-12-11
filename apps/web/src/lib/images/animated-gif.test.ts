import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { encodeAnimatedGif } from "./animated-gif";

async function solid(color: string, { width = 800, height = 400 }: { width?: number; height?: number } = {}) {
  return new Uint8Array(await sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer());
}

describe("encodeAnimatedGif", () => {
  it("plays every frame in order at the asked speed, looping", async () => {
    const animation = await encodeAnimatedGif({
      frames: [await solid("#ff0000"), await solid("#00aa00"), await solid("#0000ff")],
      frameMs: 500,
    });
    const metadata = await sharp(animation.gif, { animated: true }).metadata();
    expect(metadata.format).toBe("gif");
    expect(metadata.pages).toBe(3);
    expect(metadata.delay).toEqual([500, 500, 500]);
    expect(metadata.loop).toBe(0);
    const { data } = await sharp(animation.gif, { page: 1 }).raw().toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]]).toEqual([0, 170, 0]);
  });

  it("fits every frame to the first frame's proportions at email width", async () => {
    const animation = await encodeAnimatedGif({
      frames: [await solid("#ffffff", { width: 1200, height: 600 }), await solid("#000000", { width: 500, height: 900 })],
      frameMs: 300,
    });
    expect([animation.width, animation.height]).toEqual([600, 300]);
    const metadata = await sharp(animation.gif, { animated: true }).metadata();
    expect(metadata.width).toBe(600);
    expect(metadata.pageHeight).toBe(300);
  });

  it("keeps a small image at its own size", async () => {
    const animation = await encodeAnimatedGif({ frames: [await solid("#123456", { width: 300, height: 300 }), await solid("#654321", { width: 300, height: 300 })], frameMs: 200 });
    expect(animation.width).toBe(300);
  });

  it("plays once when looping is off", async () => {
    const animation = await encodeAnimatedGif({ frames: [await solid("#ff0000"), await solid("#0000ff")], frameMs: 400, shouldLoop: false });
    const metadata = await sharp(animation.gif, { animated: true }).metadata();
    expect(metadata.loop ?? 1).not.toBe(0);
  });

  it("refuses one frame or more than six", async () => {
    const frame = await solid("#ff0000");
    await expect(encodeAnimatedGif({ frames: [frame], frameMs: 300 })).rejects.toThrow(/2 to 6/);
    await expect(encodeAnimatedGif({ frames: Array.from({ length: 7 }, () => frame), frameMs: 300 })).rejects.toThrow(/2 to 6/);
  });
});
