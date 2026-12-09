import sharp from "sharp";
import { toPixelRegion, type CropFractions } from "./geometry";

/*
  Cut a crop out of an image file on the server. The browser cannot do this
  for most images (a cross-origin image taints a canvas), and email clients
  cannot crop at all, so the crop tool always gets a real file back.

  The crop is applied to the image as it LOOKS: EXIF orientation is applied
  first, matching how the browser showed it in the crop tool. JPEG, PNG and
  WebP keep their format; anything else (GIF, AVIF, TIFF) comes back as PNG,
  and an animated GIF keeps only its first frame.
*/

export interface CroppedImage {
  bytes: Uint8Array;
  contentType: string;
  width: number;
  height: number;
}

const ORIENTATIONS_THAT_SWAP_SIDES = new Set([5, 6, 7, 8]);

export async function cropImageBytes({
  bytes,
  contentType,
  fractions,
}: {
  bytes: Uint8Array;
  contentType: string;
  fractions: CropFractions;
}): Promise<CroppedImage> {
  const metadata = await sharp(bytes).metadata();
  if (metadata.width === undefined || metadata.height === undefined) {
    throw new Error("Image has no readable size");
  }
  const isSideSwapped = ORIENTATIONS_THAT_SWAP_SIDES.has(metadata.orientation ?? 1);
  const image = isSideSwapped
    ? { width: metadata.height, height: metadata.width }
    : { width: metadata.width, height: metadata.height };
  const region = toPixelRegion({ fractions, image });

  /*
    rotate() before extract() makes sharp extract from the upright image.
  */
  const pipeline = sharp(bytes).rotate().extract(region);
  const encoded =
    contentType === "image/jpeg"
      ? { pipeline: pipeline.jpeg({ quality: 90, mozjpeg: true }), contentType: "image/jpeg" }
      : contentType === "image/webp"
        ? { pipeline: pipeline.webp({ quality: 90 }), contentType: "image/webp" }
        : { pipeline: pipeline.png(), contentType: "image/png" };
  const output = await encoded.pipeline.toBuffer({ resolveWithObject: true });
  return {
    bytes: new Uint8Array(output.data),
    contentType: encoded.contentType,
    width: output.info.width,
    height: output.info.height,
  };
}
