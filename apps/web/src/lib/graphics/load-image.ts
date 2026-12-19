import "server-only";
import sharp from "sharp";
import { obtainAssetBinary } from "@/lib/brand-kit-extraction/rehost-brand-asset";
import { rgbToHex } from "@/lib/brand-kit-extraction/color-utils";
import { fetchRemoteImage, readBodyWithCap } from "@/lib/remote-image-fetch";
import type { GraphicProduct } from "./layout";
import type { GraphicLogo } from "./recipe";

/*
  Reads an image for a graphic and measures what the layout needs to know:
  its size, where its ink is and whether it is a cut-out.
*/

const MAX_SOURCE_PIXELS = 60_000_000;
/*
  Larger than any product is ever drawn, so a huge photo never travels
  through the SVG at full size.
*/
const MAX_SIDE = 2600;
const SVG_RASTER_WIDTH = 1200;
const SAMPLE_SIDE = 240;
/*
  Below this share of see-through pixels an image counts as a full
  rectangle: rounded window corners alone do not make a cut-out.
*/
const CUTOUT_SHARE = 0.06;

export interface LoadedGraphicImage {
  url: string;
  png: Buffer;
  width: number;
  height: number;
  crop: { x: number; y: number; width: number; height: number };
  color: string;
  transparentShare: number;
}

export type LoadGraphicImageResult = { isOk: true; image: LoadedGraphicImage } | { isOk: false; message: string };

/*
  Files in this deployment's own storage skip the public-address rules:
  a local backend serves them from 127.0.0.1.
*/
function isOwnStorageUrl(url: string): boolean {
  const base = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (base === undefined) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.origin === new URL(base).origin && parsed.pathname.startsWith("/api/storage/");
  } catch {
    return false;
  }
}

async function fetchBytes({ url, isLogo }: { url: string; isLogo: boolean }): Promise<{ isOk: true; bytes: Uint8Array } | { isOk: false; message: string }> {
  if (isOwnStorageUrl(url)) {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: "error" }).catch(() => null);
    const bytes = response === null || !response.ok ? null : await readBodyWithCap(response).catch(() => null);
    return bytes === null || bytes.byteLength === 0 ? { isOk: false, message: "We couldn't read that image from your library." } : { isOk: true, bytes };
  }
  if (isLogo) {
    const asset = await obtainAssetBinary(url);
    return asset.isOk ? { isOk: true, bytes: new Uint8Array(asset.binary.bytes) } : { isOk: false, message: asset.message };
  }
  const fetched = await fetchRemoteImage(url);
  return fetched.isOk ? { isOk: true, bytes: fetched.bytes } : { isOk: false, message: fetched.message };
}

export async function measureGraphicImage({ url, bytes }: { url: string; bytes: Uint8Array }): Promise<LoadedGraphicImage> {
  const options = { limitInputPixels: MAX_SOURCE_PIXELS, animated: false };
  const metadata = await sharp(bytes, options).metadata();
  const density = metadata.format === "svg" ? Math.min(1200, Math.max(72, (72 * SVG_RASTER_WIDTH) / Math.max(1, metadata.width ?? 1))) : undefined;
  const oriented = await sharp(bytes, { ...options, ...(density === undefined ? {} : { density }) })
    .rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .toColorspace("srgb")
    .png()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = oriented.info;

  const sample = await sharp(oriented.data)
    .resize({ width: SAMPLE_SIDE, height: SAMPLE_SIDE, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: columns, height: rows, channels } = sample.info;
  let clear = 0;
  let weight = 0;
  const sum = [0, 0, 0];
  let left = columns;
  let top = rows;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const at = (y * columns + x) * channels;
      const alpha = sample.data[at + 3]! / 255;
      if (alpha < 0.1) {
        clear += 1;
        continue;
      }
      weight += alpha;
      for (let channel = 0; channel < 3; channel += 1) {
        sum[channel]! += sample.data[at + channel]! * alpha;
      }
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  const transparentShare = clear / (columns * rows);
  const hasInk = right >= left && bottom >= top;
  const color = weight === 0 ? "#808080" : rgbToHex(sum.map((value) => Math.round(value / weight)) as [number, number, number]);
  return {
    url,
    png: oriented.data,
    width,
    height,
    crop:
      transparentShare === 0 || !hasInk
        ? { x: 0, y: 0, width: 1, height: 1 }
        : { x: left / columns, y: top / rows, width: (right - left + 1) / columns, height: (bottom - top + 1) / rows },
    color,
    transparentShare,
  };
}

export async function loadGraphicImage({ url, isLogo = false }: { url: string; isLogo?: boolean }): Promise<LoadGraphicImageResult> {
  const fetched = await fetchBytes({ url, isLogo });
  if (!fetched.isOk) {
    return fetched;
  }
  try {
    return { isOk: true, image: await measureGraphicImage({ url, bytes: fetched.bytes }) };
  } catch {
    return { isOk: false, message: "We couldn't read that image. Try a PNG, JPG or WebP." };
  }
}

export function toGraphicProduct(image: LoadedGraphicImage): GraphicProduct {
  const isCutout = image.transparentShare >= CUTOUT_SHARE;
  return {
    url: image.url,
    width: image.width,
    height: image.height,
    isCutout,
    crop: isCutout ? image.crop : { x: 0, y: 0, width: 1, height: 1 },
  };
}

export function toGraphicLogo(image: LoadedGraphicImage): GraphicLogo {
  return { url: image.url, width: image.width, height: image.height, crop: image.crop, color: image.color, isOpaque: image.transparentShare < 0.02 };
}
