import sharp from "sharp";
import { deriveProductShotPalette, type ProductShotPaletteColor } from "./palette";
import {
  getProductShotPreset,
  PRODUCT_SHOT_SIZES,
  type ProductShotSizeId,
  type ProductShotStyleId,
} from "./presets";
import { buildProductShotSvg, computeProductShotLayout } from "./product-shot-svg";

/*
  Server-side product-shot compositor (sharp, already a web dependency).

  1. Read the source (EXIF-rotated) and measure it.
  2. Lay it out for the preset and canvas (computeProductShotLayout).
  3. Cut the visible top part and scale it ONCE, with Lanczos, to the exact
     pixel size it is drawn at, so an untilted shot is placed 1:1 and UI text
     stays crisp (tilted presets render at 2x and scale down).
  4. Embed that as a PNG data URI in the preset's SVG and rasterize the SVG
     with librsvg (via sharp), then encode a 4:4:4 JPEG.

  Deterministic: the same bytes, preset, palette and size always produce the
  same output bytes (fixed-seed grain, no clocks, no randomness, no model).
*/

export interface ComposeProductShotInput {
  sourceBytes: Uint8Array;
  styleId: ProductShotStyleId | null | undefined;
  sizeId: ProductShotSizeId;
  colors: readonly ProductShotPaletteColor[];
}

export interface ComposedProductShot {
  bytes: Uint8Array;
  mimeType: "image/jpeg";
  width: number;
  height: number;
  styleId: ProductShotStyleId;
}

/*
  Sources beyond this many pixels are refused (a decompression bomb guard
  on top of remote-image-fetch's 10 MB byte cap).
*/
const MAX_SOURCE_PIXELS = 60_000_000;
const JPEG_QUALITY = 90;

export async function composeProductShot({
  sourceBytes,
  styleId,
  sizeId,
  colors,
}: ComposeProductShotInput): Promise<ComposedProductShot> {
  const preset = getProductShotPreset(styleId);
  const canvas = PRODUCT_SHOT_SIZES[sizeId];
  const palette = deriveProductShotPalette(colors);

  const oriented = await sharp(sourceBytes, { limitInputPixels: MAX_SOURCE_PIXELS, animated: false })
    .rotate()
    .png()
    .toBuffer({ resolveWithObject: true });
  const source = { width: oriented.info.width, height: oriented.info.height };

  const layout = computeProductShotLayout({ preset, canvas, source });
  /*
    A tilted shot is rasterized at 2x and scaled down, so its rotated edges
    and UI text are supersampled instead of aliased.
  */
  const scale = layout.tiltDeg === 0 ? 1 : 2;
  const visible = await sharp(oriented.data)
    .extract({
      left: layout.sourceCrop.x,
      top: layout.sourceCrop.y,
      width: layout.sourceCrop.width,
      height: layout.sourceCrop.height,
    })
    .resize({
      width: layout.image.width * scale,
      height: layout.image.height * scale,
      fit: "fill",
      kernel: "lanczos3",
    })
    .png()
    .toBuffer();

  const svg = buildProductShotSvg({
    preset,
    palette,
    layout,
    sourceHref: `data:image/png;base64,${visible.toString("base64")}`,
    isSourceCropped: true,
  });

  const output = await sharp(Buffer.from(svg), { limitInputPixels: false, density: 72 * scale })
    .resize({ width: canvas.width, height: canvas.height, fit: "fill", kernel: "lanczos3" })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: JPEG_QUALITY, chromaSubsampling: "4:4:4", mozjpeg: true })
    .toBuffer();

  return {
    bytes: new Uint8Array(output),
    mimeType: "image/jpeg",
    width: canvas.width,
    height: canvas.height,
    styleId: preset.id,
  };
}
