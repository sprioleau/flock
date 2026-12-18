import path from "node:path";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import {
  canonicalImageKey,
  computeImageFingerprint,
  FINGERPRINT_SAMPLE_HEIGHT,
  FINGERPRINT_SAMPLE_WIDTH,
  isCutoutImage,
  isLookalike,
  isSameShot,
  type ImageFingerprint,
} from "./image-fingerprint";

/*
  Calibrated on the demo brands' real photos: the thresholds must keep
  copies of one photo together, keep different photos apart, and tell two
  different shoes on one backdrop (a product set) from one shoe twice.
*/

const DEMO = path.resolve(__dirname, "../../public/demo-brands");

async function fingerprintOf(input: Buffer | string): Promise<ImageFingerprint> {
  const { data, info } = await sharp(input)
    .resize(FINGERPRINT_SAMPLE_WIDTH, FINGERPRINT_SAMPLE_HEIGHT, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return computeImageFingerprint({ rgba: data, width: info.width, height: info.height });
}

async function cropOf(file: string, fraction: number): Promise<Buffer> {
  const { width = 0, height = 0 } = await sharp(file).metadata();
  const margin = (1 - fraction) / 2;
  return sharp(file)
    .extract({
      left: Math.round(width * margin),
      top: Math.round(height * margin),
      width: Math.round(width * fraction),
      height: Math.round(height * fraction),
    })
    .toBuffer();
}

const SURF = path.join(DEMO, "patagonia/hero-surf.jpg");
const CANOES = path.join(DEMO, "patagonia/lifestyle-canoes.jpg");
const CLIMBING = path.join(DEMO, "patagonia/lifestyle-climbing.jpg");
const BLUE_SHOE = path.join(DEMO, "allbirds/product-canvas-cruiser.jpg");
const BEIGE_SHOE = path.join(DEMO, "allbirds/product-runner-nz-slip-on.jpg");

describe("image fingerprints", () => {
  let surf: ImageFingerprint;
  let blueShoe: ImageFingerprint;
  let beigeShoe: ImageFingerprint;

  beforeAll(async () => {
    [surf, blueShoe, beigeShoe] = await Promise.all([
      fingerprintOf(SURF),
      fingerprintOf(BLUE_SHOE),
      fingerprintOf(BEIGE_SHOE),
    ]);
  });

  it("treats a smaller recompressed copy and a 10% crop as the same shot", async () => {
    const small = await sharp(SURF).resize(400).jpeg({ quality: 35 }).toBuffer();
    expect(isSameShot(surf, await fingerprintOf(small))).toBe(true);
    expect(isSameShot(surf, await fingerprintOf(await cropOf(SURF, 0.9)))).toBe(true);
  });

  it("treats a tighter crop or a brightened copy as a lookalike", async () => {
    expect(isLookalike(surf, await fingerprintOf(await cropOf(SURF, 0.8)))).toBe(true);
    expect(isLookalike(surf, await fingerprintOf(await sharp(SURF).modulate({ brightness: 1.1 }).toBuffer()))).toBe(
      true,
    );
  });

  it("tells two different shoes on one backdrop apart as shots while calling them lookalikes", () => {
    expect(isSameShot(blueShoe, beigeShoe)).toBe(false);
    expect(isLookalike(blueShoe, beigeShoe)).toBe(true);
  });

  it("keeps different scenes apart", async () => {
    const [canoes, climbing] = await Promise.all([fingerprintOf(CANOES), fingerprintOf(CLIMBING)]);
    for (const [a, b] of [
      [surf, canoes],
      [surf, climbing],
      [canoes, climbing],
      [surf, blueShoe],
    ] as const) {
      expect(isLookalike(a, b)).toBe(false);
    }
  });

  it("marks a transparent logo as a cut-out and a photo as not", async () => {
    expect(isCutoutImage(await fingerprintOf(path.join(DEMO, "allbirds/logo.svg")))).toBe(true);
    expect(isCutoutImage(surf)).toBe(false);
  });
});

describe("canonicalImageKey", () => {
  it("gives one photo at two CDN sizes the same key", () => {
    expect(canonicalImageKey("https://cdn.shop.com/files/beans_600x.jpg?v=12")).toBe(
      canonicalImageKey("https://cdn.shop.com/files/beans_1200x1200.jpg?v=99"),
    );
    expect(canonicalImageKey("https://img.example.com/hero.jpg?w=600&q=80")).toBe(
      canonicalImageKey("https://img.example.com/hero.jpg?width=1200"),
    );
  });

  it("keeps different photos and query-addressed photos apart", () => {
    expect(canonicalImageKey("https://cdn.shop.com/files/beans-black.jpg")).not.toBe(
      canonicalImageKey("https://cdn.shop.com/files/beans-pinto.jpg"),
    );
    expect(canonicalImageKey("https://example.com/image?id=1")).not.toBe(
      canonicalImageKey("https://example.com/image?id=2"),
    );
  });
});
