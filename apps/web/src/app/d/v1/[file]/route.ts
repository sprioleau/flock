import { decodeDividerFileName } from "@flock/email-sdk";
import { renderDividerPng } from "@/lib/dividers/render-divider-png";

/*
  GET /d/v1/<spec>.png: the shaped section divider an email's <img> points
  at. The file name IS the spec (see the SDK's encodeDividerFileName), the
  same name always draws the same bytes and nothing is fetched from
  anywhere, so a success is cached for a year at the browser and on the CDN
  and the function runs once per divider per region. Sizes are bounded by
  the spec's ranges, so the route cannot be asked for a large image.
*/

const IMMUTABLE_CACHE = "public, max-age=31536000, s-maxage=31536000, immutable";

export async function GET(_request: Request, context: RouteContext<"/d/v1/[file]">) {
  const { file } = await context.params;
  const spec = decodeDividerFileName(file);
  if (spec === null) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  let bytes: Uint8Array;
  try {
    bytes = await renderDividerPng(spec);
  } catch (error) {
    console.error("[dividers] could not draw the divider:", error);
    return new Response(null, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
  return new Response(bytes.buffer as ArrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": IMMUTABLE_CACHE,
      "CDN-Cache-Control": IMMUTABLE_CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
