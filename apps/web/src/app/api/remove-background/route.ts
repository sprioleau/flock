import { chargeCreditForRequest } from "@/lib/auth/credits";
import { MOCK_MODEL_HEADER } from "@/lib/chat-contract";
import { logRecord } from "@/lib/observability/log";
import { IMAGE_GENERATION_CREDIT_COST } from "@/app/api/generate-image/constants";
import { generateImages, isImageGenerationMocked } from "@/app/api/generate-image/generation";
import {
  removeBackgroundRequestBodySchema,
  type RemoveBackgroundErrorResponseBody,
  type RemoveBackgroundResponseBody,
} from "./contract";
import { fetchImageBytes, keyPlainBackdrop, readAspectRatio } from "./removal";

/*
  POST /api/remove-background: the image panel's Remove background button.

  1. A plain backdrop (most product shots sit on white) is keyed out as it
     is: the subject is untouched and it is free.
  2. A busy backdrop answers "needs_redraw" with the price, unless the
     panel already asked for the redraw. Then the model redraws the subject
     from the image on a key color and that is keyed out, for the price of
     one generated image.

  Nothing is stored: the panel previews the PNG and uploads it only on Apply.
*/

const REDRAW_PROMPT =
  "The same subject as the reference image, unchanged: same shape, proportions, colors, materials, details and angle.";

function errorResponse(status: number, body: RemoveBackgroundErrorResponseBody): Response {
  return Response.json(body, { status });
}

export async function POST(request: Request) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return errorResponse(400, { error: "invalid_request", message: "Request body is not valid JSON." });
  }
  const parsedBody = removeBackgroundRequestBodySchema.safeParse(json);
  if (!parsedBody.success) {
    return errorResponse(400, {
      error: "invalid_request",
      message: parsedBody.error.issues.map((issue) => issue.message).join("; "),
    });
  }
  const { imageUrl, shouldAllowRedraw = false, alt = "" } = parsedBody.data;
  const startMs = performance.now();

  const fetched = await fetchImageBytes({ url: imageUrl });
  if (!fetched.isFetched) {
    return errorResponse(422, { error: "unreadable_image", message: fetched.message });
  }

  const keyed = await keyPlainBackdrop(fetched.bytes);
  if (keyed.isKeyed) {
    logRecord({ tag: "flock.image.removeBackground", method: "keyed", totalMs: Math.round(performance.now() - startMs) });
    const body: RemoveBackgroundResponseBody = {
      status: "done",
      method: "keyed",
      image: { base64: keyed.base64, mimeType: "image/png", alt },
      creditsCharged: 0,
      remaining: null,
    };
    return Response.json(body);
  }
  if (keyed.reason === "unreadable") {
    return errorResponse(422, { error: "unreadable_image", message: "That file isn't an image Flock can read." });
  }

  if (!shouldAllowRedraw) {
    const body: RemoveBackgroundResponseBody = { status: "needs_redraw", credits: IMAGE_GENERATION_CREDIT_COST };
    return Response.json(body);
  }

  const isMockForced = request.headers.get(MOCK_MODEL_HEADER) === "1";
  const isMockRun = isImageGenerationMocked({ isMockForced });
  const charge = await chargeCreditForRequest({ request, isMockRun, amount: IMAGE_GENERATION_CREDIT_COST });
  if (!charge.isAllowed) {
    return errorResponse(429, { error: "out_of_credits", message: charge.message });
  }
  const outcome = await generateImages({
    prompt: REDRAW_PROMPT,
    count: 1,
    referenceImageUrls: [imageUrl],
    isMockForced,
    background: "transparent",
    aspectRatio: await readAspectRatio(fetched.bytes),
  });
  logRecord({
    tag: "flock.image.removeBackground",
    method: "redrawn",
    isOk: outcome.isOk,
    totalMs: Math.round(performance.now() - startMs),
  });
  const image = outcome.isOk ? outcome.images[0] : undefined;
  if (image === undefined) {
    return errorResponse(502, {
      error: "removal_failed",
      message: outcome.isOk ? "The background couldn't be removed. Try again." : outcome.message,
    });
  }
  const body: RemoveBackgroundResponseBody = {
    status: "done",
    method: "redrawn",
    image: { base64: image.base64, mimeType: "image/png", alt },
    creditsCharged: isMockRun ? 0 : IMAGE_GENERATION_CREDIT_COST,
    remaining: charge.remaining,
  };
  return Response.json(body);
}
