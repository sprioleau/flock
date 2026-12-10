import sharp from "sharp";
import { toSecureImageUrl } from "./image-url";

/*
  Image generation for Flows on Cloudflare Workers AI (FLUX.2 klein 4B).

  The model takes multipart form data, even for a prompt alone, and answers
  with { result: { image: <base64> } }. Up to four reference images ride
  along as input_image_0 … input_image_3; each must be under 512x512, so
  they are shrunk here before sending.

  Needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (a token with Workers
  AI access). Without them the caller falls back to the mock image.
*/

export const CLOUDFLARE_IMAGE_MODEL_ID = "@cf/black-forest-labs/flux-2-klein-4b";

export const MAX_REFERENCE_IMAGES = 4;

/*
  Email hero proportions (2:1). The model accepts 256 to 1920 on each side.
*/
export const FLOW_IMAGE_SIZE = { width: 1200, height: 600 };

const MAX_REFERENCE_SIDE = 511;
const MAX_REFERENCE_BYTES = 10 * 1024 * 1024;

export type CloudflareImageConfig = { accountId: string; apiToken: string };

export function readCloudflareImageConfig(env: Record<string, string | undefined>): CloudflareImageConfig | null {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
  const apiToken = env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
  if (accountId.length === 0 || apiToken.length === 0) {
    return null;
  }
  return { accountId, apiToken };
}

type CloudflarePayload = { result?: { image?: unknown }; errors?: { code?: number }[] };

const FLAGGED_OUTPUT_CODE = 3030;
const FLAGGED_OUTPUT_ATTEMPTS = 3;

export type CloudflareImageOutcome =
  | { isGenerated: true; base64: string; mimeType: string }
  | { isGenerated: false; message: string };

/*
  Download one reference image and shrink it to fit the model's limit.
  Only https links are fetched, and big files are refused before decoding.
*/
export async function prepareReferenceImage({
  url,
  fetchImpl = fetch,
}: {
  url: string;
  fetchImpl?: typeof fetch;
}): Promise<Blob> {
  const secureUrl = toSecureImageUrl(url);
  if (!secureUrl.startsWith("https://")) {
    throw new Error("Reference images must be https links");
  }
  const response = await fetchImpl(secureUrl);
  if (!response.ok) {
    throw new Error(`Reference image answered ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_REFERENCE_BYTES) {
    throw new Error("Reference image is too large");
  }
  const resized = await sharp(bytes)
    .resize({ width: MAX_REFERENCE_SIDE, height: MAX_REFERENCE_SIDE, fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
  return new Blob([new Uint8Array(resized)], { type: "image/png" });
}

export type CloudflareImageSize = { width: number; height: number };

export function buildCloudflareImageForm({
  prompt,
  referenceImages,
  size = FLOW_IMAGE_SIZE,
}: {
  prompt: string;
  referenceImages: Blob[];
  size?: CloudflareImageSize;
}): FormData {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("width", String(size.width));
  form.append("height", String(size.height));
  referenceImages.slice(0, MAX_REFERENCE_IMAGES).forEach((image, index) => {
    form.append(`input_image_${index}`, image, `reference-${index}.png`);
  });
  return form;
}

function toFriendlyMessage(status: number): string {
  if (status === 401 || status === 403) {
    return "The Cloudflare token was refused. Check that it has Workers AI access.";
  }
  if (status === 429) {
    return "Today's free image quota is used up. Try again tomorrow.";
  }
  if (status === 400) {
    return "The image service declined this prompt. Try rephrasing it.";
  }
  return "The image service returned an unexpected error.";
}

export async function generateCloudflareImage({
  config,
  form,
  fetchImpl = fetch,
}: {
  config: CloudflareImageConfig;
  form: FormData;
  fetchImpl?: typeof fetch;
}): Promise<CloudflareImageOutcome> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(config.accountId)}/ai/run/${CLOUDFLARE_IMAGE_MODEL_ID}`;
  let response: Response | null = null;
  let payload: CloudflarePayload | null = null;
  /*
    The model's safety check sometimes flags an ordinary result (error
    3030). Each attempt draws a new random seed, so a retry or two
    usually clears it.
  */
  for (let attempt = 0; attempt < FLAGGED_OUTPUT_ATTEMPTS; attempt += 1) {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiToken}` },
      body: form,
    });
    payload = (await response.json().catch(() => null)) as CloudflarePayload | null;
    const isFlagged = payload?.errors?.some((error) => error.code === FLAGGED_OUTPUT_CODE) === true;
    if (response.ok || !isFlagged) {
      break;
    }
  }
  if (response === null || !response.ok) {
    const isFlagged = payload?.errors?.some((error) => error.code === FLAGGED_OUTPUT_CODE) === true;
    return {
      isGenerated: false,
      message: isFlagged
        ? "The image service flagged its result. Run it again or reword the prompt."
        : toFriendlyMessage(response?.status ?? 500),
    };
  }
  const image = payload?.result?.image;
  if (typeof image !== "string" || image.length === 0) {
    return { isGenerated: false, message: "The image service sent back no image." };
  }
  return { isGenerated: true, base64: image, mimeType: detectMimeType(image) };
}

/*
  The model's base64 carries no media type. Read it from the first bytes.
*/
export function detectMimeType(base64: string): string {
  if (base64.startsWith("iVBOR")) {
    return "image/png";
  }
  if (base64.startsWith("UklGR")) {
    return "image/webp";
  }
  return "image/jpeg";
}
