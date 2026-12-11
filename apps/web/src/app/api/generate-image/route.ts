import { chargeCreditForRequest } from "@/lib/auth/credits";
import { MOCK_MODEL_HEADER } from "@/lib/chat-contract";
import { resolveBrandContext } from "@/app/api/chat/brand-context";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";
import { IMAGE_GENERATION_CREDIT_COST } from "./constants";
import {
  generateImageRequestBodySchema,
  type GenerateImageErrorResponseBody,
  type GenerateImageResponseBody,
} from "./contract";
import { generateImages, isImageGenerationMocked } from "./generation";

/*
  POST /api/generate-image — the image panel's Generate with AI button (the
  agent path calls the same core module from the /api/chat executor).

  Makes one to three images from a prompt and optional reference images on
  the Flows image model and returns them as base64. Nothing is stored: the
  panel previews them and uploads only the one the person applies, so a run
  they don't like leaves nothing behind in Convex.

  Billing matches a Flows Generate image run: IMAGE_GENERATION_CREDIT_COST
  per image, charged up front for the whole run. Mock runs (x-flock-mock, or
  no Cloudflare credentials) cost nothing.
*/

function errorResponse(status: number, body: GenerateImageErrorResponseBody): Response {
  return Response.json(body, { status });
}

export async function POST(request: Request) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return errorResponse(400, {
      error: "invalid_request",
      message: "Request body is not valid JSON.",
    });
  }

  const parsedBody = generateImageRequestBodySchema.safeParse(json);
  if (!parsedBody.success) {
    return errorResponse(400, {
      error: "invalid_request",
      message: parsedBody.error.issues.map((issue) => issue.message).join("; "),
    });
  }
  const { prompt, count = 1, referenceImageUrls = [], aspectRatio, documentId, background } = parsedBody.data;

  const isMockForced = request.headers.get(MOCK_MODEL_HEADER) === "1";
  const isMockRun = isImageGenerationMocked({ isMockForced });
  const charge = await chargeCreditForRequest({
    request,
    isMockRun,
    amount: count * IMAGE_GENERATION_CREDIT_COST,
  });
  if (!charge.isAllowed) {
    return errorResponse(429, { error: "out_of_credits", message: charge.message });
  }

  const sessionId = getSessionIdFromCookieHeader(request.headers.get("cookie"));
  const brandContext = await resolveBrandContext({ sessionId, documentId });
  const outcome = await generateImages({
    prompt,
    count,
    referenceImageUrls,
    isMockForced,
    brandGenerationContext: brandContext?.generation ?? null,
    ...(background === undefined ? {} : { background }),
    ...(aspectRatio === undefined ? {} : { aspectRatio }),
  });
  if (!outcome.isOk) {
    return errorResponse(502, { error: "generation_failed", message: outcome.message });
  }

  const body: GenerateImageResponseBody = {
    images: outcome.images,
    failedCount: outcome.failedCount,
    remaining: charge.remaining,
  };
  return Response.json(body);
}
