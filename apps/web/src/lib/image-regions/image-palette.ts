import sharp from "sharp";

/*
  An image's main colors, measured from its pixels (no model call): what an
  email band, a background or a button next to it should agree with, and
  what a search for "a photo that sits well on yellow" ranks by.
*/

export interface PaletteColor {
  hex: string;
  /*
    Share of the picture, 0 to 1.
  */
  share: number;
}

const SAMPLE_SIDE = 64;
const QUANTUM = 16;
const MERGE_DISTANCE = 12;
const MIN_SHARE = 0.03;
const MAX_COLORS = 5;

export type Rgb = [number, number, number];

function toHex(rgb: Rgb): string {
  return `#${rgb.map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0")).join("")}`;
}

export function hexToRgb(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (match === null) return null;
  const value = parseInt(match[1]!, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/*
  CIE Lab, so distances follow what the eye sees: two yellows a designer
  would call the same are close, a yellow and a lime are not.
*/
export function toLab([r, g, b]: Rgb): Rgb {
  const linear = [r, g, b].map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  const x = (linear[0] * 0.4124 + linear[1] * 0.3576 + linear[2] * 0.1805) / 0.95047;
  const y = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  const z = (linear[0] * 0.0193 + linear[1] * 0.1192 + linear[2] * 0.9505) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

export function colorDistance(a: string, b: string): number {
  const [left, right] = [hexToRgb(a), hexToRgb(b)];
  if (left === null || right === null) return Number.POSITIVE_INFINITY;
  const [l1, a1, b1] = toLab(left);
  const [l2, a2, b2] = toLab(right);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

export async function measurePalette(bytes: Uint8Array): Promise<PaletteColor[]> {
  const { data, info } = await sharp(bytes, { failOn: "none" })
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize({ width: SAMPLE_SIDE, height: SAMPLE_SIDE, fit: "inside" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const buckets = new Map<string, { count: number; sum: Rgb }>();
  const pixelCount = info.width * info.height;
  for (let index = 0; index < pixelCount; index += 1) {
    const offset = index * info.channels;
    const rgb: Rgb = [data[offset]!, data[offset + 1]!, data[offset + 2]!];
    const key = rgb.map((value) => Math.floor(value / QUANTUM)).join(",");
    const bucket = buckets.get(key) ?? { count: 0, sum: [0, 0, 0] };
    bucket.count += 1;
    bucket.sum = [bucket.sum[0] + rgb[0], bucket.sum[1] + rgb[1], bucket.sum[2] + rgb[2]];
    buckets.set(key, bucket);
  }
  const merged: Array<{ hex: string; count: number; sum: Rgb }> = [];
  for (const bucket of [...buckets.values()].sort((a, b) => b.count - a.count)) {
    const mean = bucket.sum.map((value) => value / bucket.count) as Rgb;
    const hex = toHex(mean);
    const near = merged.find((color) => colorDistance(color.hex, hex) < MERGE_DISTANCE);
    if (near === undefined) {
      merged.push({ hex, count: bucket.count, sum: [...bucket.sum] as Rgb });
    } else {
      near.count += bucket.count;
      near.sum = [near.sum[0] + bucket.sum[0], near.sum[1] + bucket.sum[1], near.sum[2] + bucket.sum[2]];
      near.hex = toHex(near.sum.map((value) => value / near.count) as Rgb);
    }
  }
  return merged
    .sort((a, b) => b.count - a.count)
    .map((color) => ({ hex: color.hex, share: Math.round((color.count / pixelCount) * 1000) / 1000 }))
    .filter((color) => color.share >= MIN_SHARE)
    .slice(0, MAX_COLORS);
}

/*
  How well an image goes with a color, 0 (not at all) to 1 (its main color
  is that color): the closest palette color, weighted by how much of the
  picture it covers.
*/
export function paletteMatch({ palette, hex }: { palette: readonly PaletteColor[]; hex: string }): number {
  let best = 0;
  for (const color of palette) {
    const closeness = Math.max(0, 1 - colorDistance(color.hex, hex) / 50);
    best = Math.max(best, closeness * Math.min(1, color.share * 2.5));
  }
  return Math.round(best * 1000) / 1000;
}

export async function isAnimatedImage(bytes: Uint8Array): Promise<boolean> {
  const metadata = await sharp(bytes, { failOn: "none" }).metadata();
  return (metadata.pages ?? 1) > 1;
}
