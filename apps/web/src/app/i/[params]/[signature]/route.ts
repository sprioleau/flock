import { fetchRemoteImage } from "@/lib/remote-image-fetch";
import {
  getImageProxyTransform,
  getIsAllowedProxySource,
  readImageProxySecret,
  verifyImageProxySegments,
} from "@/lib/image-proxy/image-proxy-url";
import { transformImage } from "@/lib/image-proxy/transform-image";

/*
  GET /i/<params>/<signature>: the image transform proxy that email <img>
  tags point at. A valid URL always maps to the same bytes, so a success is
  cached for a year at the browser and on Vercel's CDN; the function only
  runs on the first request for each URL (per CDN region).

  Failures are never cached, so a blip while fetching the original heals on
  the next open instead of sticking for a year.
*/

const IMMUTABLE_CACHE = "public, max-age=31536000, s-maxage=31536000, immutable";

function failure(status: number): Response {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(_request: Request, context: RouteContext<"/i/[params]/[signature]">) {
  const secret = readImageProxySecret();
  if (secret === null) {
    console.error("[image-proxy] IMAGE_PROXY_SECRET is not set");
    return failure(503);
  }
  const { params: segment, signature } = await context.params;
  const verified = verifyImageProxySegments({ segment, signature, secret });
  if (!verified.isOk) {
    return failure(verified.reason === "signature" ? 403 : 400);
  }
  const { params } = verified;
  if (!getIsAllowedProxySource({ sourceUrl: params.s })) {
    return failure(403);
  }

  const fetched = await fetchRemoteImage(params.s);
  if (!fetched.isOk) {
    return failure(502);
  }

  let transformed: Awaited<ReturnType<typeof transformImage>>;
  try {
    transformed = await transformImage({
      bytes: fetched.bytes,
      contentType: fetched.contentType,
      transform: getImageProxyTransform(params),
      outputWidth: params.w,
    });
  } catch (error) {
    console.error("[image-proxy] could not transform the image:", error);
    return failure(422);
  }

  return new Response(transformed.bytes.buffer as ArrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": transformed.contentType,
      "Content-Length": String(transformed.bytes.byteLength),
      "Cache-Control": IMMUTABLE_CACHE,
      "CDN-Cache-Control": IMMUTABLE_CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
