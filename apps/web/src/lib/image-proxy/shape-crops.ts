import { applyShapeCrops, getShapeCropAspect, withEstimatedFillRowRatios, type EmailDocument } from "@flock/email-sdk";
import {
  buildImageProxyParams,
  DEFAULT_PROXY_WIDTH,
  getIsAllowedProxySource,
  readImageProxySecret,
  signImageProxyUrl,
} from "./image-proxy-url";
import { rehostOutsideImage } from "./rehost-outside-image";
import { PRODUCTION_SITE_ORIGIN } from "../site-origin";

/*
  Server-side half of automatic shape crops (the SDK's shape-crop module
  decides which images need one). Before an email leaves Flock as HTML (the
  export dialog, a test send, the MCP export), every shaped image without a
  crop of its own is pointed at a signed /i/ proxy URL for its shape's
  preset, e.g. the square for a circle, placed around the image's focal
  point (or the upward-biased default). An image with a fixed `aspect` (a
  grid or mosaic tile) takes the same path to its own preset, and a
  fill-row image to the ratio the editor measured for its row, or, when an
  agent switched fill row on and nobody has opened the editor since, to
  the SDK's estimate from the document (render/estimate-fill-row).
  The proxy works the crop out from the image itself, so nothing here needs
  the image's size.

  The stored document is untouched: the canvas keeps the original (CSS
  holds the shape there) and the crop tool still opens on the whole image.

  The proxy only fetches Flock's own storage, so a shaped image from an
  outside host is first copied into storage (rehost-outside-image, with its
  SSRF rails and per-instance cache) and the copy is cropped. If the copy
  fails, or the deployment has no IMAGE_PROXY_SECRET, the image keeps its
  original src; CSS still crops it in the clients that support it.

  `origin` is where the proxy URLs point: the request's origin when there
  is one (as the crop tool does), otherwise the production site.
*/

/*
  At most this many outside images are copied per delivery, so one request
  cannot fan out into an unbounded number of fetches.
*/
export const MAX_REHOSTS_PER_DELIVERY = 8;

/*
  Twice the display width for retina screens, or the proxy default when
  the block has no width.
*/
function resolveOutputWidth(displayWidth: number | undefined): number {
  return displayWidth === undefined ? DEFAULT_PROXY_WIDTH : displayWidth * 2;
}

/*
  Distinct srcs of shaped images that need a crop but live outside the
  hosts the proxy may fetch.
*/
function collectOutsideShapedSrcs({
  document,
  convexUrl,
}: {
  document: EmailDocument;
  convexUrl: string | undefined;
}): string[] {
  const srcs = new Set<string>();
  for (const block of Object.values(document)) {
    if (block.type !== "image" || getShapeCropAspect(block.properties) === null) {
      continue;
    }
    if (!getIsAllowedProxySource({ sourceUrl: block.properties.src, convexUrl })) {
      srcs.add(block.properties.src);
    }
  }
  return [...srcs];
}

export async function applyShapeCropsForDelivery({
  document: storedDocument,
  origin = PRODUCTION_SITE_ORIGIN,
  secret = readImageProxySecret(),
  convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL,
  rehostImage = (sourceUrl) => rehostOutsideImage({ sourceUrl, convexUrl }),
}: {
  document: EmailDocument;
  origin?: string;
  secret?: string | null;
  convexUrl?: string;
  rehostImage?: (sourceUrl: string) => Promise<string | null>;
}): Promise<EmailDocument> {
  if (secret === null) {
    return storedDocument;
  }
  const document = withEstimatedFillRowRatios(storedDocument);
  const outsideSrcs = collectOutsideShapedSrcs({ document, convexUrl }).slice(0, MAX_REHOSTS_PER_DELIVERY);
  const storedCopies = new Map<string, string>();
  await Promise.all(
    outsideSrcs.map(async (src) => {
      const storedUrl = await rehostImage(src).catch(() => null);
      if (storedUrl !== null && getIsAllowedProxySource({ sourceUrl: storedUrl, convexUrl })) {
        storedCopies.set(src, storedUrl);
      }
    }),
  );
  return applyShapeCrops(document, ({ src, preset, ratio, focalPoint, displayWidth }) => {
    const sourceUrl = storedCopies.get(src) ?? src;
    if (!getIsAllowedProxySource({ sourceUrl, convexUrl })) {
      return null;
    }
    const params = buildImageProxyParams({
      sourceUrl,
      transform: preset === null ? { kind: "ratio", ratio, focalPoint } : { kind: "preset", preset, focalPoint },
      width: resolveOutputWidth(displayWidth),
    });
    return signImageProxyUrl({ params, origin, secret });
  });
}
