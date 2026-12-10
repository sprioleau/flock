import { resolveBrandContext } from "@/app/api/chat/brand-context";
import { createProductShot } from "@/lib/product-shot/create-product-shot";
import { DEFAULT_PRODUCT_SHOT_SIZE_ID } from "@/lib/product-shot/presets";
import { productShotRequestBodySchema } from "@/lib/product-shot/product-shot-client";

/*
  POST /api/library/product-shot: turn a library or brand-kit image (a UI
  screenshot or product photo) into on-brand hero art and keep it as a NEW
  library image. The original is untouched.

  Deterministic compositing with sharp (lib/product-shot), so it is free
  and the real UI is never redrawn. The style defaults to the brand's art
  direction recorded in its image style doc.

  Contract (lib/product-shot/product-shot-client codes against exactly this):
    request:  { sessionId, url, style?, size?, documentId? }
    response: { isOk: true, url, styleId } | { isOk: false, message }
*/

function failureResponse({ message, status }: { message: string; status: number }): Response {
  return Response.json({ isOk: false, message }, { status });
}

export async function POST(request: Request) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return failureResponse({ status: 400, message: "That request wasn't valid JSON." });
  }
  const parsedBody = productShotRequestBodySchema.safeParse(json);
  if (!parsedBody.success) {
    return failureResponse({ status: 400, message: "That product shot request isn't valid." });
  }
  const { sessionId, url, style, size = DEFAULT_PRODUCT_SHOT_SIZE_ID, documentId } = parsedBody.data;

  const brandContext = await resolveBrandContext({ sessionId, documentId: documentId ?? null });
  const outcome = await createProductShot({
    sessionId,
    sourceUrl: url,
    sizeId: size,
    brandGenerationContext: brandContext?.generation ?? null,
    ...(style === undefined ? {} : { styleId: style }),
  });
  if (!outcome.isOk) {
    return failureResponse({ status: outcome.status, message: outcome.message });
  }
  return Response.json({ isOk: true, url: outcome.src, styleId: outcome.styleId });
}
