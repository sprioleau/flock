import sharp from "sharp";
import {
  fitRatioWithin,
  getFullCropRect,
  resolveCropRatio,
  toCropFractions,
  toPixelRegion,
  type CropFractions,
} from "../image-crop/geometry";
import type { ImageProxyTransform } from "./image-proxy-url";

/*
  The proxy's image work: crop the upright image (EXIF orientation applied
  first, matching what the editor showed), shrink it to the output width
  (never enlarge) and encode it. sharp is deterministic for the same input
  and options, so the same URL always yields the same bytes.

  JPEG, PNG and WebP keep their format; anything else becomes PNG, and an
  animated GIF keeps only its first frame.
*/

export interface TransformedImage {
  bytes: Uint8Array;
  contentType: string;
  width: number;
  height: number;
}

const ORIENTATIONS_THAT_SWAP_SIDES = new Set([5, 6, 7, 8]);

function resolveFractions({
  transform,
  image,
}: {
  transform: ImageProxyTransform;
  image: { width: number; height: number };
}): CropFractions {
  if (transform.kind === "crop") {
    return transform;
  }
  /*
    A preset is the largest centered region of its ratio: a portrait photo
    loses its top and bottom, a landscape one its sides.
  */
  const ratio = resolveCropRatio({ ratioId: transform.preset, image }) ?? image.width / image.height;
  const rect = fitRatioWithin({ within: getFullCropRect(image), ratio });
  return toCropFractions({ rect, image });
}

export async function transformImage({
  bytes,
  contentType,
  transform,
  outputWidth,
}: {
  bytes: Uint8Array;
  contentType: string;
  transform: ImageProxyTransform;
  outputWidth: number;
}): Promise<TransformedImage> {
  const metadata = await sharp(bytes).metadata();
  if (metadata.width === undefined || metadata.height === undefined) {
    throw new Error("Image has no readable size");
  }
  const isSideSwapped = ORIENTATIONS_THAT_SWAP_SIDES.has(metadata.orientation ?? 1);
  const image = isSideSwapped
    ? { width: metadata.height, height: metadata.width }
    : { width: metadata.width, height: metadata.height };
  const region = toPixelRegion({ fractions: resolveFractions({ transform, image }), image });

  /*
    rotate() before extract() makes sharp extract from the upright image.
    Output metadata is stripped by default, so the result has no EXIF
    orientation left to apply twice.
  */
  const pipeline = sharp(bytes)
    .rotate()
    .extract(region)
    .resize({ width: outputWidth, withoutEnlargement: true });
  const encoded =
    contentType === "image/jpeg"
      ? { pipeline: pipeline.jpeg({ quality: 85, mozjpeg: true }), contentType: "image/jpeg" }
      : contentType === "image/webp"
        ? { pipeline: pipeline.webp({ quality: 85 }), contentType: "image/webp" }
        : { pipeline: pipeline.png({ compressionLevel: 9 }), contentType: "image/png" };
  const output = await encoded.pipeline.toBuffer({ resolveWithObject: true });
  return {
    bytes: new Uint8Array(output.data),
    contentType: encoded.contentType,
    width: output.info.width,
    height: output.info.height,
  };
}
