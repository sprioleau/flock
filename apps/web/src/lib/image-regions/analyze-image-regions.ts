import "server-only";
import { google } from "@ai-sdk/google";
import { generateObject } from "ai";
import sharp from "sharp";
import { z } from "zod";
import type { ImageFocalPoint, RegionBox } from "@flock/email-sdk";
import { IMAGE_ANALYSIS_VERSION, type ImageAnalysis } from "@convex/model/imageRegions";
import { isAnimatedImage, measurePalette, type PaletteColor } from "./image-palette";
import { getIsAllowedProxySource } from "@/lib/image-proxy/image-proxy-url";
import { createTraceId, hashIdentifier } from "@/lib/observability/log";
import { modelTelemetryFor } from "@/lib/observability/model-telemetry";

/*
  ONE ANALYSIS PER IMAGE FILE. A single vision call (Gemini flash-lite, the
  same cheap bucket as saved-section enrichment) looks at a small copy of
  the image and returns boxes for the text baked into it, faces, logos and
  the main subject, plus a focal point and whether it is a photograph at
  all. The result is stored (convex/imageRegions.ts) and every later crop
  decision is geometry over it (packages/email-sdk render/safe-zone).

  COST. The copy is at most ANALYSIS_MAX_SIDE px on its long side, which
  Gemini bills as one or two 258-token tiles; with the prompt (about 200
  tokens) and the reply (about 100) that is under 800 tokens per image,
  roughly a hundredth of a cent at flash-lite prices, once per file.

  FREE-TIER FRIENDLY SCHEMA. Boxes are plain number arrays in Gemini's own
  [ymin, xmin, ymax, xmax] on 0 to 1000 convention, with no `pattern`,
  `propertyNames`, minimum or length keywords (free models refuse some of
  those). Anything malformed is dropped here, not rejected by the schema.

  FAILS SOFT. A fetch, decode or model failure returns null and nothing is
  stored, so the image behaves exactly as it did before safe zones.
*/

export const ANALYSIS_MODEL_ID = "gemini-3.5-flash-lite";
export const ANALYSIS_MAX_SIDE = 768;
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const MODEL_TIMEOUT_MS = 30_000;

/*
  Detail: the mean absolute Laplacian of a 256px greyscale copy, a cheap
  measure of edges. Soft color blobs and gradients sit near 1; a product
  shot on a white sweep (mostly empty) about 4; photographs and designed
  graphics 8 to 35 (measured on the demo brands' images). Below
  MIN_PHOTO_DETAIL an image is not a photo whatever the model says.
  (A histogram entropy cannot tell: a smooth gradient uses as many grey
  levels as a photograph.)
*/
export const MIN_PHOTO_DETAIL = 2.5;
const DETAIL_SAMPLE_SIDE = 256;

export async function measureImageDetail(image: Buffer): Promise<number> {
  const { data, info } = await sharp(image)
    .flatten({ background: "#ffffff" })
    .greyscale()
    .resize(DETAIL_SAMPLE_SIDE, DETAIL_SAMPLE_SIDE, { fit: "inside" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  let sum = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const index = y * width + x;
      const laplacian =
        4 * data[index]! - data[index - 1]! - data[index + 1]! - data[index - width]! - data[index + width]!;
      sum += Math.abs(laplacian);
      count += 1;
    }
  }
  return count === 0 ? 0 : sum / count;
}

const boxSchema = z.array(z.number()).describe("[ymin, xmin, ymax, xmax] on a 0 to 1000 scale");

export const imageRegionsModelSchema = z.object({
  isPhoto: z
    .boolean()
    .describe(
      "True for a photograph, a product shot or designed artwork that shows something. False only for flat color blocks, blurry color blobs, gradients, plain patterns, placeholders or anything with nothing recognisable in it.",
    ),
  text: z.array(boxSchema).describe("Every block of readable words baked into the image (headlines, captions, labels, prices). Not tiny incidental text."),
  faces: z.array(boxSchema).describe("Every human face, including hair and chin."),
  logos: z.array(boxSchema).describe("Every brand logo or wordmark."),
  subjects: z.array(boxSchema).describe("The main subject or subjects (a product, a person, a dish). Empty for a texture or scenery with no subject."),
  focus: z.array(z.number()).describe("[y, x] on a 0 to 1000 scale: the single point a crop should keep in view."),
  description: z
    .string()
    .describe("What is shown, in a short phrase someone would search for: subject, setting and mood (\"green squeeze bottle of olive oil on marble, bright daylight\")."),
});

export type ImageRegionsModelOutput = z.infer<typeof imageRegionsModelSchema>;

export const ANALYSIS_PROMPT = [
  "Locate what a crop of this image must keep. Use [ymin, xmin, ymax, xmax] boxes on a 0 to 1000 scale, tight around each item.",
  "text: blocks of words baked into the image. faces: human faces. logos: brand logos or wordmarks. subjects: the main subject.",
  "focus: the one point to keep in view. isPhoto: false only when nothing recognisable is shown (flat color, color blobs, gradients, plain patterns, placeholders).",
  "description: a short phrase naming what is shown, the setting and the mood.",
  "Return empty arrays when there is nothing of a kind.",
].join("\n");

function toFraction(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value / 1000, 0), 1) : null;
}

export function toRegionBoxes(boxes: readonly (readonly number[])[]): RegionBox[] {
  return boxes.flatMap((box) => {
    if (box.length !== 4) return [];
    const [a, b, c, d] = box.map(toFraction);
    if (a === null || b === null || c === null || d === null) return [];
    const top = Math.min(a, c);
    const left = Math.min(b, d);
    const width = Math.abs(d - b);
    const height = Math.abs(c - a);
    return width > 0.005 && height > 0.005 ? [{ x: left, y: top, width, height }] : [];
  });
}

function toFocalPoint(output: ImageRegionsModelOutput, subjects: readonly RegionBox[]): ImageFocalPoint | undefined {
  const [y, x] = output.focus.map(toFraction);
  if (output.focus.length === 2 && x !== null && x !== undefined && y !== null && y !== undefined) {
    return { x, y };
  }
  const [first] = subjects;
  return first === undefined ? undefined : { x: first.x + first.width / 2, y: first.y + first.height / 2 };
}

/*
  Turns the model's reply and the measured image into the stored analysis.
*/
export function buildImageAnalysis({
  output,
  width,
  height,
  detail,
  palette,
  isAnimated,
}: {
  output: ImageRegionsModelOutput;
  width: number;
  height: number;
  detail: number;
  palette?: PaletteColor[];
  isAnimated?: boolean;
}): ImageAnalysis {
  const subject = toRegionBoxes(output.subjects);
  const focalPoint = toFocalPoint(output, subject);
  return {
    regions: {
      text: toRegionBoxes(output.text),
      faces: toRegionBoxes(output.faces),
      logo: toRegionBoxes(output.logos),
      subject,
    },
    ...(focalPoint === undefined ? {} : { focalPoint }),
    width,
    height,
    isPhoto: output.isPhoto && detail >= MIN_PHOTO_DETAIL,
    ...(palette === undefined || palette.length === 0 ? {} : { palette }),
    ...(isAnimated === undefined ? {} : { isAnimated }),
    ...(typeof output.description === "string" && output.description.trim().length > 0 ? { description: output.description.trim() } : {}),
    analysisVersion: IMAGE_ANALYSIS_VERSION,
  };
}

export type GenerateRegions = (args: { image: Buffer; sessionId: string }) => Promise<ImageRegionsModelOutput>;

async function generateRegionsWithGemini({ image, sessionId }: { image: Buffer; sessionId: string }): Promise<ImageRegionsModelOutput> {
  const { object } = await generateObject({
    model: google(ANALYSIS_MODEL_ID),
    schema: imageRegionsModelSchema,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: ANALYSIS_PROMPT },
          { type: "file", mediaType: "image/jpeg", data: image.toString("base64") },
        ],
      },
    ],
    abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    /*
      One retry: a live run saw about one reply in four fail on the first
      try and pass on the next.
    */
    maxRetries: 1,
    telemetry: modelTelemetryFor({
      operation: "image.regions",
      traceId: createTraceId(),
      isMock: false,
      sessionHash: hashIdentifier(sessionId),
    }),
  });
  return object;
}

async function fetchImageBytes(url: string, fetchImpl: typeof fetch): Promise<Buffer | null> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) return null;
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_SOURCE_BYTES) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.byteLength > MAX_SOURCE_BYTES ? null : bytes;
}

/*
  Analyse one image, or null when it cannot be: an address outside Flock's
  own storage (and the demo assets), a failed fetch or decode, no model key
  or a model failure.
*/
export async function analyzeImageRegions({
  url,
  sessionId,
  fetchImpl = fetch,
  generate = generateRegionsWithGemini,
  isAllowedSource = (sourceUrl: string) => getIsAllowedProxySource({ sourceUrl }),
  hasModelKey = Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY),
}: {
  url: string;
  sessionId: string;
  fetchImpl?: typeof fetch;
  generate?: GenerateRegions;
  isAllowedSource?: (sourceUrl: string) => boolean;
  hasModelKey?: boolean;
}): Promise<ImageAnalysis | null> {
  if (!hasModelKey || !isAllowedSource(url)) return null;
  try {
    const bytes = await fetchImageBytes(url, fetchImpl);
    if (bytes === null) return null;
    const source = sharp(bytes, { failOn: "none" }).rotate();
    const metadata = await source.metadata();
    const isQuarterTurned = (metadata.orientation ?? 1) >= 5;
    const width = (isQuarterTurned ? metadata.height : metadata.width) ?? 0;
    const height = (isQuarterTurned ? metadata.width : metadata.height) ?? 0;
    if (width === 0 || height === 0) return null;
    const small = await source
      .clone()
      .flatten({ background: "#ffffff" })
      .resize({ width: ANALYSIS_MAX_SIDE, height: ANALYSIS_MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
    const [detail, palette, isAnimated] = await Promise.all([measureImageDetail(small), measurePalette(small), isAnimatedImage(bytes)]);
    const output = await generate({ image: small, sessionId });
    return buildImageAnalysis({ output, width, height, detail, palette, isAnimated });
  } catch {
    return null;
  }
}
