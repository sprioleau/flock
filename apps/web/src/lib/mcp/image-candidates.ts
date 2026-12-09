import { getCache } from "@vercel/functions";
import sharp from "sharp";

/*
  Generated images that nobody has kept yet.

  The rule: generating stores nothing durable. A run's candidates wait here
  until one is applied (then stored in Convex) or they expire. Unpicked
  images never reach Convex storage or the content studio.

  Backed by Vercel's Runtime Cache, so an apply_image call finds its
  candidate even when it lands on a different function instance than the
  generate_images call that made it. Off Vercel, @vercel/functions falls
  back to an in-process cache, which is all local development needs.
*/

export interface ImageCandidate {
  candidateId: string;
  ownerUserId: string;
  base64: string;
  mimeType: string;
  alt: string;
  prompt: string;
}

/*
  The slice of RuntimeCache this store uses, so tests can pass a plain map.
*/
export interface CandidateCache {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options: { ttl: number; name?: string }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface ImageCandidateStore {
  put(candidate: Omit<ImageCandidate, "candidateId">): Promise<ImageCandidate>;
  get(args: { candidateId: string; ownerUserId: string }): Promise<ImageCandidate | null>;
  delete(candidateId: string): Promise<void>;
  ttlMinutes: number;
}

const DEFAULT_TTL_MINUTES = 30;
/*
  Runtime Cache items top out at 2 MB; leave room for the JSON around the
  image.
*/
export const MAX_CACHED_IMAGE_BASE64_LENGTH = 1_800_000;

function createCandidateId(): string {
  return `img_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

/*
  Re-encode an image that would not fit in one cache item as a JPEG, lowering
  quality until it does. Most model output already fits and passes through.
*/
export async function fitImageForCache({
  base64,
  mimeType,
  maxBase64Length = MAX_CACHED_IMAGE_BASE64_LENGTH,
}: {
  base64: string;
  mimeType: string;
  maxBase64Length?: number;
}): Promise<{ base64: string; mimeType: string }> {
  if (base64.length <= maxBase64Length) {
    return { base64, mimeType };
  }
  const source = Buffer.from(base64, "base64");
  for (const quality of [88, 80, 70, 60, 50]) {
    const encoded = (await sharp(source).jpeg({ quality, mozjpeg: true }).toBuffer()).toString("base64");
    if (encoded.length <= maxBase64Length) {
      return { base64: encoded, mimeType: "image/jpeg" };
    }
  }
  throw new Error("The generated image is too large to hold for preview.");
}

function isImageCandidate(value: unknown): value is ImageCandidate {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ImageCandidate).candidateId === "string" &&
    typeof (value as ImageCandidate).ownerUserId === "string" &&
    typeof (value as ImageCandidate).base64 === "string"
  );
}

export function createImageCandidateStore({
  cache = getCache({ namespace: "flock-mcp-image-candidates" }),
  ttlMinutes = DEFAULT_TTL_MINUTES,
}: {
  cache?: CandidateCache;
  ttlMinutes?: number;
} = {}): ImageCandidateStore {
  return {
    ttlMinutes,
    async put(input) {
      const fitted = await fitImageForCache({ base64: input.base64, mimeType: input.mimeType });
      const candidate: ImageCandidate = { ...input, ...fitted, candidateId: createCandidateId() };
      await cache.set(candidate.candidateId, candidate, { ttl: ttlMinutes * 60, name: "mcp-image-candidate" });
      return candidate;
    },
    async get({ candidateId, ownerUserId }) {
      const candidate = await cache.get(candidateId);
      /*
        Someone else's candidate reads as missing, never as forbidden: the
        id says nothing about whether it exists.
      */
      return isImageCandidate(candidate) && candidate.ownerUserId === ownerUserId ? candidate : null;
    },
    async delete(candidateId) {
      await cache.delete(candidateId);
    },
  };
}
