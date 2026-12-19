import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { fetchAuthMutation, fetchAuthQuery } from "@/lib/auth/auth-server";
import { after } from "next/server";
import { analyzeAndStoreImageRegions, createImageRegionsStore } from "@/lib/image-regions/store-image-regions";
import { createTraceId, logFailure, logRecord, summarizeError } from "@/lib/observability/log";
import { logModelCall, logModelFailure, type ModelTelemetryContext } from "@/lib/observability/model-telemetry";
import {
  buildCloudflareImageForm,
  CLOUDFLARE_IMAGE_MODEL_ID,
  generateCloudflareImage,
  prepareReferenceImage,
  readCloudflareImageConfig,
} from "@/lib/flows/cloudflare-image";
import { withNoTextInImage, withoutBrandName } from "@/lib/flows/image-prompt";
import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  IMAGE_SIZE_BY_ASPECT_RATIO,
  MAX_IMAGES_PER_GENERATION,
  MAX_REFERENCE_IMAGES_PER_GENERATION,
  MOCK_IMAGE_MODEL_ID,
  type ImageAspectRatio,
} from "./constants";
import { createMockCutoutSource, createMockImagePng } from "./mock-image";
import {
  buildBackdropPromptLine,
  isUsableCutout,
  keyOutBackground,
  pickBackdropKey,
  type BackdropKey,
} from "@/lib/images/background-removal";
import { buildBrandedImagePrompt } from "@/lib/brand-image-prompt";
import type { BrandGenerationContext } from "@/lib/brand-generation-context";

/*
  AI image generation for image blocks: the server-only core shared by the
  /api/generate-image route (the panel's Generate button, one to three
  images at once) and the /api/chat generateImage executor (the agent path).

  Both run on the model Flows uses, FLUX.2 klein on Cloudflare Workers AI,
  with optional reference images. Every result is stored in Convex and
  registered in the session's library before its https URL goes back to the
  caller.

  Follows the send-test-email.ts module conventions: outcome unions instead of
  throws, raw provider errors stay in the server log, callers get one clean
  human sentence, and every generation emits a `flock.image.request` JSON
  cost-log line (the image analogue of `flock.chat.request`).

  ARCHITECTURAL INVARIANT: base64 image data NEVER goes to Convex — not in
  ops, not in block properties. The only durable artifact is the storage
  upload; documents reference it by plain https URL.
*/

/*
  ---------------------------------------------------------------------------
  Alt text derivation (QA personas flag missing alt — always provide one)
  ---------------------------------------------------------------------------
*/

const MAX_ALT_TEXT_LENGTH = 160;

/*
  Collapse whitespace and cap at a word boundary — the prompt IS the alt text.
*/
export function deriveImageAltFromPrompt(prompt: string): string {
  const collapsed = prompt.replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_ALT_TEXT_LENGTH) {
    return collapsed;
  }
  const truncated = collapsed.slice(0, MAX_ALT_TEXT_LENGTH);
  const lastSpaceIndex = truncated.lastIndexOf(" ");
  return (lastSpaceIndex > 0 ? truncated.slice(0, lastSpaceIndex) : truncated).trimEnd();
}

/*
  ---------------------------------------------------------------------------
  Base64 → binary (the upload path POSTs raw bytes, never base64)
  ---------------------------------------------------------------------------
*/

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

/*
  Decode base64 into bytes, rejecting malformed input instead of silently truncating.
*/
export function base64ToUint8Array(base64: string): Uint8Array {
  const normalized = base64.trim();
  if (normalized.length === 0 || normalized.length % 4 !== 0 || !BASE64_PATTERN.test(normalized)) {
    throw new Error("base64ToUint8Array: input is not valid base64.");
  }
  return new Uint8Array(Buffer.from(normalized, "base64"));
}

/*
  ---------------------------------------------------------------------------
  Generation
  ---------------------------------------------------------------------------
*/

export type GenerateImageFailureReason = "invalid_reference" | "generation_failed";

export type GenerateEmailImageOutcome =
  | {
      isGenerated: true;
      base64: string;
      mimeType: string;
      /*
        Alt text derived from the prompt — committed alongside src.
      */
      alt: string;
      modelId: string;
    }
  | { isGenerated: false; reason: GenerateImageFailureReason; message: string };

/*
  True when a generation will be served by the deterministic mock: the
  caller asked for it (x-flock-mock), or no Cloudflare credentials exist.
  Mock runs cost no credits.
*/
export function isImageGenerationMocked({
  isMockForced = false,
  env = process.env,
}: {
  isMockForced?: boolean;
  env?: Record<string, string | undefined>;
}): boolean {
  return isMockForced || readCloudflareImageConfig(env) === null;
}

/*
  Leads the prompt when reference images ride along. Without it the model
  treats them as loose inspiration and invents a new subject.
*/
export const REFERENCE_IMAGE_PROMPT_LINE =
  "Use the reference image as the subject: keep the same person, product or object, with the same appearance, face, hair, clothing and colors. Change only what the request below asks for.";

/*
  The prompt the model sees: the person's words, the brand's look when a
  brand is known (its name dropped, since the model's safety check flags
  painted trademarks), and the no-text rule Flows uses.

  With reference images the brand context is left out: the references
  carry the look, and the long brand notes drown out a short request like
  "her jumping with her hands in the air".
*/
export function buildImageModelPrompt({
  prompt,
  brandGenerationContext,
  referenceImageCount = 0,
}: {
  prompt: string;
  brandGenerationContext: BrandGenerationContext | null;
  referenceImageCount?: number;
}): string {
  if (referenceImageCount > 0) {
    return withNoTextInImage(`${REFERENCE_IMAGE_PROMPT_LINE}\n\nRequest: ${prompt.trim()}`);
  }
  return withNoTextInImage(
    withoutBrandName({
      prompt: buildBrandedImagePrompt({ prompt, context: brandGenerationContext }),
      brandName: brandGenerationContext?.brandName ?? null,
    }),
  );
}

export type PrepareReferenceImagesOutcome =
  | { isPrepared: true; images: Blob[] }
  | { isPrepared: false; message: string };

/*
  Download and shrink every reference image once, so a three-image run does
  not fetch them three times.
*/
export async function prepareReferenceImages({
  urls,
  fetchImpl = fetch,
}: {
  urls: readonly string[];
  fetchImpl?: typeof fetch;
}): Promise<PrepareReferenceImagesOutcome> {
  try {
    const images = await Promise.all(
      urls.slice(0, MAX_REFERENCE_IMAGES_PER_GENERATION).map((url) => prepareReferenceImage({ url, fetchImpl })),
    );
    return { isPrepared: true, images };
  } catch {
    return { isPrepared: false, message: "One of the reference images couldn't be read. Remove it and try again." };
  }
}

export interface GenerateEmailImageInput {
  prompt: string;
  brandGenerationContext?: BrandGenerationContext | null;
  aspectRatio?: ImageAspectRatio;
  /*
    Already prepared by prepareReferenceImages. Ignored by the mock.
  */
  referenceImages?: Blob[];
  /*
    Force the deterministic mock (route: x-flock-mock header).
  */
  isMockForced?: boolean;
  /*
    Varies the mock's colors between images of one run.
  */
  variation?: number;
  /*
    Paint the subject on this solid key color, for a transparent cutout
    (see lib/images/background-removal.ts). The brand look is left out:
    its scene language fights an isolated subject.
  */
  backdropKey?: BackdropKey;
  /*
    Env source, overridable in tests.
  */
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

/*
  Generate one image (base64 + mime type + derived alt) from a text prompt.
*/
export async function generateEmailImage({
  prompt,
  brandGenerationContext = null,
  aspectRatio = DEFAULT_IMAGE_ASPECT_RATIO,
  referenceImages = [],
  isMockForced = false,
  variation = 0,
  backdropKey,
  env = process.env,
  fetchImpl = fetch,
}: GenerateEmailImageInput): Promise<GenerateEmailImageOutcome> {
  const basePrompt = buildImageModelPrompt({
    prompt,
    brandGenerationContext: backdropKey === undefined ? brandGenerationContext : null,
    referenceImageCount: isMockForced ? 0 : referenceImages.length,
  });
  const modelPrompt = backdropKey === undefined ? basePrompt : `${basePrompt}\n\n${buildBackdropPromptLine(backdropKey)}`;
  const startMs = performance.now();
  const config = readCloudflareImageConfig(env);
  const isUsingMock = isMockForced || config === null;
  const modelId = isUsingMock ? MOCK_IMAGE_MODEL_ID : CLOUDFLARE_IMAGE_MODEL_ID;
  const alt = deriveImageAltFromPrompt(prompt);
  const traceId = createTraceId();
  const telemetryContext: ModelTelemetryContext = {
    operation: "image.generate",
    traceId,
    isMock: isUsingMock,
  };

  function logRequest(details: { isOk: boolean; outputBytes?: number; reason?: string }) {
    logRecord({
      tag: "flock.image.request",
      traceId,
      model: modelId,
      isMock: isUsingMock,
      totalMs: Math.round(performance.now() - startMs),
      /*
        The prompt LENGTH, never the prompt — prompts are user content.
      */
      promptChars: modelPrompt.length,
      referenceImageCount: referenceImages.length,
      aspectRatio,
      ...details,
    });
  }

  if ((isUsingMock || config === null) && backdropKey !== undefined) {
    const mockCutout = await createMockCutoutSource({ prompt: `${prompt} #${variation + 1}`, aspectRatio, backdropKey });
    logRequest({ isOk: true, outputBytes: Math.round(mockCutout.base64.length * 0.75) });
    return { isGenerated: true, base64: mockCutout.base64, mimeType: mockCutout.mimeType, alt, modelId };
  }
  if (isUsingMock || config === null) {
    const mockImage = createMockImagePng({
      prompt: variation === 0 ? modelPrompt : `${modelPrompt} #${variation + 1}`,
      aspectRatio,
    });
    logRequest({ isOk: true, outputBytes: Math.round(mockImage.base64.length * 0.75) });
    return { isGenerated: true, base64: mockImage.base64, mimeType: mockImage.mimeType, alt, modelId };
  }

  const providerCallStartMs = performance.now();
  const outcome = await generateCloudflareImage({
    config,
    form: buildCloudflareImageForm({
      prompt: modelPrompt,
      referenceImages,
      size: IMAGE_SIZE_BY_ASPECT_RATIO[aspectRatio],
    }),
    fetchImpl,
  }).catch((error: unknown) => {
    logModelFailure(telemetryContext, error);
    return { isGenerated: false as const, message: "The image service couldn't be reached." };
  });
  if (!outcome.isGenerated) {
    logRequest({ isOk: false, reason: outcome.message });
    return { isGenerated: false, reason: "generation_failed", message: outcome.message };
  }
  logModelCall(telemetryContext, {
    provider: "cloudflare",
    modelId,
    latencyMs: performance.now() - providerCallStartMs,
  });
  logRequest({ isOk: true, outputBytes: Math.round(outcome.base64.length * 0.75) });
  return { isGenerated: true, base64: outcome.base64, mimeType: outcome.mimeType, alt, modelId };
}

/*
  ---------------------------------------------------------------------------
  Storage upload
  ---------------------------------------------------------------------------
*/

export type StoreImageOutcome =
  | { isStored: true; src: string }
  | { isStored: false; message: string };

/*
  Library registration context (Content Studio Stage S).
*/
export interface StoreImageRegistrationInput {
  /*
    The calling browser's anonymous session id — the library owner.
  */
  sessionId: string;
  /*
    The generation prompt (provenance; also seeds the display name).
  */
  prompt?: string;
  /*
    Prompt-derived alt text, stored alongside the asset.
  */
  alt?: string;
  /*
    Where the image came from, when it was made from another image (a
    product shot records its screenshot's URL).
  */
  sourceUrl?: string;
  /*
    The library name to show. Left out, the server seeds one from the
    prompt or the kind.
  */
  name?: string;
  /*
    The recipe a graphic was baked from (lib/graphics), as JSON, so the
    library can reopen it.
  */
  graphicRecipe?: string;
}

export interface StoreImageInConvexInput {
  base64: string;
  mimeType: string;
  /*
    When present, the upload is REGISTERED in the session's asset library
    (kind "generated") — registration subsumes the getFileUrl step. Absent
    (no session cookie on the request) falls back to the bare
    upload-and-resolve path with a server log, so generation still works.
  */
  registration?: StoreImageRegistrationInput;
}

/*
  Upload generated image bytes to Convex storage, register them in the
  calling session's asset library (Content Studio Stage S — EVERY successful
  generation registers unconditionally, per binding owner decision), and
  resolve the serving URL. Goes through the AUTHENTICATED helpers (auth-server.ts), not a
  bare client: `assets.register` is keyed by resolveOwnerId.
*/
export async function storeImageInConvex({
  base64,
  mimeType,
  registration,
}: StoreImageInConvexInput): Promise<StoreImageOutcome> {
  try {
    const bytes = base64ToUint8Array(base64);
    /*
      Authenticated: `assets.register` below is keyed by resolveOwnerId, so a
      generated image filed by a bare client would never reach the browser's
      library once identity exists.
    */
    const postUrl = await fetchAuthMutation(api.files.generateUploadUrl, {});
    const response = await fetch(postUrl, {
      method: "POST",
      headers: { "Content-Type": mimeType },
      /*
        base64ToUint8Array returns a fresh, exact-length buffer — safe to wrap.
      */
      body: new Blob([bytes.buffer as ArrayBuffer], { type: mimeType }),
    });
    if (!response.ok) {
      throw new Error(`Storage upload failed with status ${response.status}`);
    }
    const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
    if (registration !== undefined) {
      const { url } = await fetchAuthMutation(api.assets.register, {
        sessionId: registration.sessionId,
        storageId,
        kind: "generated",
        ...(registration.prompt === undefined ? {} : { prompt: registration.prompt }),
        ...(registration.alt === undefined ? {} : { alt: registration.alt }),
        ...(registration.sourceUrl === undefined ? {} : { sourceUrl: registration.sourceUrl }),
        ...(registration.name === undefined ? {} : { name: registration.name }),
        ...(registration.graphicRecipe === undefined ? {} : { graphicRecipe: registration.graphicRecipe }),
      });
      scheduleImageRegions({ sessionId: registration.sessionId, url });
      return { isStored: true, src: url };
    }
    /*
      No session context: keep the pre-registry behavior (the file is a
      legacy unregistered upload) and leave a trace for the Stage M backfill.
    */
    logRecord({
      tag: "flock.image.storedUnregistered",
      message: "no session id on the request — the upload joined storage but not a library",
    });
    const src = await fetchAuthQuery(api.files.getFileUrl, { storageId });
    if (src === null) {
      throw new Error("Uploaded image has no serving URL");
    }
    return { isStored: true, src };
  } catch (error) {
    const summary = summarizeError(error);
    logFailure({
      tag: "flock.image.storeFailed",
      errorCode: summary.code,
      errorName: summary.name,
      statusCode: summary.statusCode,
      message: summary.message,
    });
    return { isStored: false, message: "the generated image couldn't be saved to storage." };
  }
}

/*
  ---------------------------------------------------------------------------
  Generate + store, the shape both callers use
  ---------------------------------------------------------------------------
*/

export interface GeneratedImage {
  src: string;
  alt: string;
}

/*
  An image that exists only in memory: what the panel previews before the
  person applies one. Never stored, never sent to Convex.
*/
export interface UnstoredImage {
  base64: string;
  mimeType: string;
  alt: string;
}

export type GenerateImagesOutcome =
  | { isOk: true; images: UnstoredImage[]; failedCount: number }
  | { isOk: false; message: string };

export interface GenerateImagesInput {
  prompt: string;
  /*
    One to three. Each image is a separate model call with a fresh seed.
  */
  count?: number;
  referenceImageUrls?: readonly string[];
  aspectRatio?: ImageAspectRatio;
  isMockForced?: boolean;
  brandGenerationContext?: BrandGenerationContext | null;
  /*
    "transparent" paints each subject on a key color and keys it out, so
    every image comes back as a PNG with a transparent background.
  */
  background?: "transparent";
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

/*
  Model only: one to three images in parallel, kept in memory. Succeeds when
  at least one image lands; failedCount says how many did not.
*/
export async function generateImages({
  prompt,
  count = 1,
  referenceImageUrls = [],
  aspectRatio,
  isMockForced = false,
  brandGenerationContext = null,
  background,
  env = process.env,
  fetchImpl = fetch,
}: GenerateImagesInput): Promise<GenerateImagesOutcome> {
  const backdropKey = background === "transparent" ? pickBackdropKey(prompt) : undefined;
  const imageCount = Math.min(Math.max(1, Math.floor(count)), MAX_IMAGES_PER_GENERATION);
  const isMocked = isImageGenerationMocked({ isMockForced, env });
  let referenceImages: Blob[] = [];
  if (!isMocked && referenceImageUrls.length > 0) {
    const prepared = await prepareReferenceImages({ urls: referenceImageUrls, fetchImpl });
    if (!prepared.isPrepared) {
      return { isOk: false, message: prepared.message };
    }
    referenceImages = prepared.images;
  }

  const results = await Promise.all(
    Array.from({ length: imageCount }, async (_unused, variation): Promise<UnstoredImage | string> => {
      const generation = await generateEmailImage({
        prompt,
        brandGenerationContext,
        referenceImages,
        isMockForced,
        variation,
        env,
        fetchImpl,
        ...(aspectRatio === undefined ? {} : { aspectRatio }),
        ...(backdropKey === undefined ? {} : { backdropKey }),
      });
      if (!generation.isGenerated) {
        return generation.message;
      }
      if (backdropKey === undefined) {
        return { base64: generation.base64, mimeType: generation.mimeType, alt: generation.alt };
      }
      return cutOut({ base64: generation.base64, alt: generation.alt });
    }),
  );

  const images = results.filter((result): result is UnstoredImage => typeof result !== "string");
  if (images.length === 0) {
    const firstMessage = results.find((result): result is string => typeof result === "string");
    return { isOk: false, message: firstMessage ?? "The image didn't finish. Try again." };
  }
  return { isOk: true, images, failedCount: results.length - images.length };
}

/*
  Key out the backdrop of a transparent-background generation. A cut that
  found no subject counts as a failed image rather than an empty PNG.
*/
async function cutOut({ base64, alt }: { base64: string; alt: string }): Promise<UnstoredImage | string> {
  try {
    const cutout = await keyOutBackground(base64ToUint8Array(base64), { method: "chroma" });
    if (!isUsableCutout(cutout)) {
      return "The background couldn't be separated from the subject. Try again.";
    }
    return { base64: cutout.png.toString("base64"), mimeType: "image/png", alt };
  } catch (error) {
    logFailure({ tag: "flock.image.cutoutFailed", message: summarizeError(error).message });
    return "The background couldn't be removed. Try again.";
  }
}

export type GenerateAndStoreImagesOutcome =
  | { isOk: true; images: GeneratedImage[]; failedCount: number }
  | { isOk: false; message: string };

export interface GenerateAndStoreImagesInput extends GenerateImagesInput {
  /*
    The calling browser's anonymous session id (or null when the request
    carried no session cookie) — the library the images register under.
  */
  sessionId: string | null;
  /*
    Overridable in tests (the real one needs Convex).
  */
  storeImage?: typeof storeImageInConvex;
}

/*
  Generate, then store and register every image. Only for callers whose
  request IS the intent to keep the result, such as the agent's
  generateImage, which puts its one image straight on a block. The panel
  uses generateImages and stores only the image the person applies.
*/
export async function generateAndStoreImages({
  sessionId,
  storeImage = storeImageInConvex,
  ...generationInput
}: GenerateAndStoreImagesInput): Promise<GenerateAndStoreImagesOutcome> {
  const generation = await generateImages(generationInput);
  if (!generation.isOk) {
    return generation;
  }
  const stored = await Promise.all(
    generation.images.map(async (image): Promise<GeneratedImage | null> => {
      const storage = await storeImage({
        base64: image.base64,
        mimeType: image.mimeType,
        ...(sessionId === null
          ? {}
          : { registration: { sessionId, prompt: generationInput.prompt, alt: image.alt } }),
      });
      return storage.isStored ? { src: storage.src, alt: image.alt } : null;
    }),
  );
  const images = stored.filter((image): image is GeneratedImage => image !== null);
  if (images.length === 0) {
    return { isOk: false, message: "The image was made but couldn't be saved. Try again." };
  }
  return { isOk: true, images, failedCount: generation.failedCount + stored.length - images.length };
}

/*
  The new image's safe zone (lib/image-regions), analysed after the
  response so generation never waits on it. Outside a request (tests,
  scripts) there is nothing to schedule on, and it is skipped.
*/
function scheduleImageRegions({ sessionId, url }: { sessionId: string; url: string }): void {
  try {
    after(async () => {
      await analyzeAndStoreImageRegions({
        urls: [url],
        sessionId,
        store: createImageRegionsStore({ sessionId, query: fetchAuthQuery, mutation: fetchAuthMutation }),
      });
    });
  } catch {
    /*
      No request scope.
    */
  }
}
