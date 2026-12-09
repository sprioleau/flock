import { applyShapeCrops, type EmailDocument } from "@flock/email-sdk";
import {
  buildImageProxyParams,
  DEFAULT_PROXY_WIDTH,
  getIsAllowedProxySource,
  readImageProxySecret,
  signImageProxyUrl,
} from "./image-proxy-url";
import { PRODUCTION_SITE_ORIGIN } from "../site-origin";

/*
  Server-side half of automatic shape crops (the SDK's shape-crop module
  decides which images need one). Before an email leaves Flock as HTML (the
  export dialog, a test send, the MCP export), every shaped image without a
  crop of its own is pointed at a signed /i/ proxy URL for its shape's
  preset, e.g. the centred square for a circle. The proxy works the crop
  out from the image itself, so nothing here needs the image's size.

  The stored document is untouched: the canvas keeps the original (CSS
  holds the shape there) and the crop tool still opens on the whole image.

  Images the proxy may not fetch (outside hosts) and deployments without
  IMAGE_PROXY_SECRET keep their original src; CSS still crops them in the
  clients that support it.

  `origin` is where the proxy URLs point: the request's origin when there
  is one (as the crop tool does), otherwise the production site.
*/

/*
  Twice the display width for retina screens, or the proxy default when
  the block has no width.
*/
function resolveOutputWidth(displayWidth: number | undefined): number {
  return displayWidth === undefined ? DEFAULT_PROXY_WIDTH : displayWidth * 2;
}

export function applyShapeCropsForDelivery({
  document,
  origin = PRODUCTION_SITE_ORIGIN,
  secret = readImageProxySecret(),
  convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL,
}: {
  document: EmailDocument;
  origin?: string;
  secret?: string | null;
  convexUrl?: string;
}): EmailDocument {
  if (secret === null) {
    return document;
  }
  return applyShapeCrops(document, ({ src, preset, displayWidth }) => {
    if (!getIsAllowedProxySource({ sourceUrl: src, convexUrl })) {
      return null;
    }
    const params = buildImageProxyParams({
      sourceUrl: src,
      transform: { kind: "preset", preset },
      width: resolveOutputWidth(displayWidth),
    });
    return signImageProxyUrl({ params, origin, secret });
  });
}
