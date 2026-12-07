import type { ConvexHttpClient } from "convex/browser";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { FLOW_RUN_CREDIT_COST, resolveNodeInputs, type FlowGraph } from "@flock/flows";
import { resolveBrandContext } from "@/app/api/chat/brand-context";
import { MOCK_IMAGE_MODEL_ID } from "@/app/api/generate-image/constants";
import { deriveImageAltFromPrompt, storeImageInConvex } from "@/app/api/generate-image/generation";
import { createMockImagePng } from "@/app/api/generate-image/mock-image";
import { chargeCreditForRequest } from "@/lib/auth/credits";
import { buildBrandedImagePrompt } from "@/lib/brand-image-prompt";
import { MOCK_MODEL_HEADER } from "@/lib/chat-contract";
import {
  buildCloudflareImageForm,
  CLOUDFLARE_IMAGE_MODEL_ID,
  generateCloudflareImage,
  MAX_REFERENCE_IMAGES,
  prepareReferenceImage,
  readCloudflareImageConfig,
} from "@/lib/flows/cloudflare-image";
import { withNoTextInImage, withoutBrandName } from "@/lib/flows/image-prompt";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";

/*
  One ▶ on an image node: the wired prompt (plus brand style when a Brand
  node is wired in) and up to four wired images as references go to the
  image model; the result is stored in the person's library and its URL
  becomes the node's output.

  Runs as the mock image when Cloudflare isn't configured or the mock
  header is set. Mock runs cost nothing.
*/

type ImageRunContext = {
  convex: ConvexHttpClient;
  flowId: Id<"flows">;
  graph: FlowGraph;
  nodeId: string;
};

function errorResponse({ status, error, message }: { status: number; error: string; message: string }): Response {
  return Response.json({ error, message }, { status });
}

export async function runImageNode({ request, context }: { request: Request; context: ImageRunContext }) {
  const { convex, flowId, graph, nodeId } = context;
  const inputs = resolveNodeInputs({ graph, nodeId });
  const basePrompt = inputs.texts.join("\n\n").trim();
  if (basePrompt.length === 0) {
    return errorResponse({ status: 409, error: "refused", message: "The prompt wired into this image is empty." });
  }

  const sessionId = getSessionIdFromCookieHeader(request.headers.get("cookie"));
  const brandContext = inputs.hasBrand ? await resolveBrandContext({ sessionId }) : null;
  const prompt = withNoTextInImage(
    withoutBrandName({
      prompt: buildBrandedImagePrompt({ prompt: basePrompt, context: brandContext?.generation ?? null }),
      brandName: brandContext?.generation.brandName ?? null,
    }),
  );

  const config = readCloudflareImageConfig(process.env);
  const isMockRun = request.headers.get(MOCK_MODEL_HEADER) === "1" || config === null;
  const charge = await chargeCreditForRequest({ request, isMockRun, amount: FLOW_RUN_CREDIT_COST.image });
  if (!charge.isAllowed) {
    return errorResponse({ status: 429, error: "out_of_credits", message: charge.message });
  }

  const runRecord = {
    flowId,
    nodeId,
    resolvedPrompt: prompt,
    modelId: isMockRun ? MOCK_IMAGE_MODEL_ID : CLOUDFLARE_IMAGE_MODEL_ID,
    isMockRun,
    creditCost: isMockRun || charge.isUnlimited ? 0 : FLOW_RUN_CREDIT_COST.image,
  };

  async function fail(message: string): Promise<Response> {
    await convex
      .mutation(api.flows.recordRun, { ...runRecord, status: "failed", errorMessage: message.slice(0, 500) })
      .catch(() => undefined);
    return errorResponse({ status: 502, error: "generation_failed", message });
  }

  let base64: string;
  let mimeType: string;
  if (isMockRun || config === null) {
    const mock = createMockImagePng({ prompt, aspectRatio: "16:9" });
    base64 = mock.base64;
    mimeType = mock.mimeType;
  } else {
    let referenceImages: Blob[];
    try {
      referenceImages = await Promise.all(
        inputs.imageUrls.slice(0, MAX_REFERENCE_IMAGES).map((url) => prepareReferenceImage({ url })),
      );
    } catch {
      return fail("One of the wired images couldn't be read. Check its link and try again.");
    }
    const outcome = await generateCloudflareImage({
      config,
      form: buildCloudflareImageForm({ prompt, referenceImages }),
    }).catch(() => ({ isGenerated: false as const, message: "The image service couldn't be reached." }));
    if (!outcome.isGenerated) {
      return fail(outcome.message);
    }
    base64 = outcome.base64;
    mimeType = outcome.mimeType;
  }

  const alt = deriveImageAltFromPrompt(basePrompt);
  const stored = await storeImageInConvex({
    base64,
    mimeType,
    ...(sessionId === null ? {} : { registration: { sessionId, prompt: basePrompt, alt } }),
  });
  if (!stored.isStored) {
    return fail("The image was made but couldn't be saved. Try again.");
  }
  await convex.mutation(api.flows.recordRun, { ...runRecord, status: "succeeded", outputImageUrl: stored.src });
  return Response.json({ imageUrl: stored.src, isMockRun, remaining: charge.remaining });
}
