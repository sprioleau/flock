import { logRecord } from "@/lib/observability/log";
import { encodeAnimatedGif } from "@/lib/images/animated-gif";
import { fetchImageBytes } from "@/app/api/remove-background/removal";
import {
  animateImagesRequestBodySchema,
  type AnimateImagesErrorResponseBody,
  type AnimateImagesResponseBody,
} from "./contract";

/*
  POST /api/animate-images: the image panel's Animate tool. Two to six
  image links become one looping GIF. No model runs and nothing is
  charged. Nothing is stored: the panel previews the GIF and uploads it
  only on Apply, the same as a generated image.
*/

function errorResponse(status: number, body: AnimateImagesErrorResponseBody): Response {
  return Response.json(body, { status });
}

export async function POST(request: Request) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return errorResponse(400, { error: "invalid_request", message: "Request body is not valid JSON." });
  }
  const parsedBody = animateImagesRequestBodySchema.safeParse(json);
  if (!parsedBody.success) {
    return errorResponse(400, {
      error: "invalid_request",
      message: parsedBody.error.issues.map((issue) => issue.message).join("; "),
    });
  }
  const { frameUrls, frameMs, shouldLoop = true, fit, alt = "" } = parsedBody.data;
  const startMs = performance.now();

  const fetched = await Promise.all(frameUrls.map((url) => fetchImageBytes({ url })));
  const frames: Uint8Array[] = [];
  for (const [index, outcome] of fetched.entries()) {
    if (!outcome.isFetched) {
      return errorResponse(422, { error: "unreadable_image", message: `Frame ${index + 1}: ${outcome.message}` });
    }
    frames.push(outcome.bytes);
  }

  try {
    const animation = await encodeAnimatedGif({ frames, frameMs, shouldLoop, fit });
    logRecord({
      tag: "flock.image.animate",
      frameCount: animation.frameCount,
      fit: fit ?? "fill",
      outputBytes: animation.gif.byteLength,
      totalMs: Math.round(performance.now() - startMs),
    });
    const body: AnimateImagesResponseBody = {
      image: { base64: animation.gif.toString("base64"), mimeType: "image/gif", alt },
      width: animation.width,
      height: animation.height,
      bytes: animation.gif.byteLength,
    };
    return Response.json(body);
  } catch {
    return errorResponse(422, {
      error: "animation_failed",
      message: "One of the frames isn't an image Flock can read. Remove it and try again.",
    });
  }
}
