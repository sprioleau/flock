import sharp from "sharp";
import { IMAGE_ASPECT_RATIOS, type ImageAspectRatio } from "@/app/api/generate-image/constants";
import { toSecureImageUrl } from "@/lib/flows/image-url";
import { isUsableCutout, keyOutBackground, readImageBackdrop } from "@/lib/images/background-removal";

/*
  Server core of /api/remove-background: fetch the block's image and, when
  its backdrop is one plain color, key it out as it is. Busy backdrops go
  through the paid redraw path in the route instead.
*/

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

export type FetchImageOutcome = { isFetched: true; bytes: Uint8Array } | { isFetched: false; message: string };

/*
  Only https links are fetched (an http link to a public host is upgraded),
  and big files are refused before decoding.
*/
export async function fetchImageBytes({
  url,
  fetchImpl = fetch,
}: {
  url: string;
  fetchImpl?: typeof fetch;
}): Promise<FetchImageOutcome> {
  const secureUrl = toSecureImageUrl(url);
  if (!secureUrl.startsWith("https://")) {
    return { isFetched: false, message: "Only images on https links can have their background removed." };
  }
  try {
    const response = await fetchImpl(secureUrl);
    if (!response.ok) {
      return { isFetched: false, message: "The image couldn't be downloaded." };
    }
    const declaredLength = Number(response.headers.get("content-length") ?? "0");
    if (declaredLength > MAX_IMAGE_BYTES) {
      return { isFetched: false, message: "The image is too large (15 MB at most)." };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_IMAGE_BYTES) {
      return { isFetched: false, message: "The image is too large (15 MB at most)." };
    }
    return { isFetched: true, bytes };
  } catch {
    return { isFetched: false, message: "The image couldn't be downloaded." };
  }
}

export type KeyPlainBackdropOutcome =
  | { isKeyed: true; base64: string }
  | { isKeyed: false; reason: "busy_backdrop" | "no_subject" | "unreadable" };

/*
  Key out the image's own backdrop when it is one plain color.
*/
export async function keyPlainBackdrop(bytes: Uint8Array): Promise<KeyPlainBackdropOutcome> {
  try {
    const reading = await readImageBackdrop(bytes);
    if (!reading.isPlain) {
      return { isKeyed: false, reason: "busy_backdrop" };
    }
    const cutout = await keyOutBackground(bytes);
    if (!isUsableCutout(cutout)) {
      return { isKeyed: false, reason: "no_subject" };
    }
    return { isKeyed: true, base64: cutout.png.toString("base64") };
  } catch {
    return { isKeyed: false, reason: "unreadable" };
  }
}

/*
  The model's supported proportion closest to the image's own, so a redraw
  keeps roughly the same shape.
*/
export function closestAspectRatio({ width, height }: { width: number; height: number }): ImageAspectRatio {
  const target = Math.log(width / height);
  let best: ImageAspectRatio = "1:1";
  let bestGap = Number.POSITIVE_INFINITY;
  for (const ratio of IMAGE_ASPECT_RATIOS) {
    const [ratioWidth, ratioHeight] = ratio.split(":").map(Number) as [number, number];
    const gap = Math.abs(Math.log(ratioWidth / ratioHeight) - target);
    if (gap < bestGap) {
      best = ratio;
      bestGap = gap;
    }
  }
  return best;
}

export async function readAspectRatio(bytes: Uint8Array): Promise<ImageAspectRatio> {
  const { width, height } = await sharp(bytes).metadata();
  return width !== undefined && height !== undefined && width > 0 && height > 0
    ? closestAspectRatio({ width, height })
    : "1:1";
}
