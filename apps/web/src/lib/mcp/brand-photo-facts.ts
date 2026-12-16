import sharp from "sharp";
import type { CreateDraftInput, ImageSafeZone } from "@flock/email-sdk";
import type { BrandKit } from "@/lib/brand-kit";
import { fetchBinaryResource, fetchLeadingBytes } from "@/lib/brand-kit-extraction/fetch-page";
import { readImageHeaderSize, type ImageHeaderSize } from "@/lib/image-header-size";
import {
  computeImageFingerprint,
  FINGERPRINT_SAMPLE_HEIGHT,
  FINGERPRINT_SAMPLE_WIDTH,
  type ImageFingerprint,
} from "@/lib/image-fingerprint";

/*
  What create_email_drafts knows about each photo it may place: its pixel
  size, and whether it is a drawing.

  WHY. The image fill and the lead photo crop both decide from a photo's
  proportion, and the pool keeps logos and icons out by their size. Kits
  scanned before the scan stored sizes, and photos the caller passes in
  (read_web_page's lead), carry no width or height. Batch 03 shows what
  that cost: Rancho Gordo's banner lead stayed a thin strip because its
  proportion was unknown, and Sea Wolf's 250 by 164 logo cutout filled two
  photo tiles because nothing said it was small.

  THE SAME SHOT TWICE. read_web_page stores its own copy of a page's photo
  and the brand scan stored another, so one picture arrives under two
  addresses (Sea Wolf's IMG_1019 was the hero and a tile). Each photo also
  gets the visual fingerprint the in-app path uses (lib/image-fingerprint),
  so the fill's no-repeat rule sees through the second address.

  BOUNDED. Every kit photo and caller photo is read once, all at once with
  a short timeout, at most MAX_MEASURED per call, and each answer is cached
  for a while by address, so repeated drafts for one brand cost nothing. A
  file over MAX_FINGERPRINT_BYTES is measured from its header alone. An
  image that does not answer is simply not measured.
*/

const LEADING_BYTES = 64 * 1024;
const MAX_FINGERPRINT_BYTES = 8 * 1024 * 1024;
const MEASURE_TIMEOUT_MS = 4_000;
const MAX_MEASURED = 16;
const FACTS_TTL_MS = 30 * 60 * 1000;

export interface PhotoFacts extends ImageHeaderSize {
  fingerprint?: ImageFingerprint;
}

export type MeasureImageHeader = (url: string) => Promise<PhotoFacts | null>;

const factsCache = new Map<string, { facts: PhotoFacts | null; expiresAtMs: number }>();

export function clearBrandPhotoFactsCache(): void {
  factsCache.clear();
}

async function fingerprintBytes(bytes: Uint8Array): Promise<ImageFingerprint | undefined> {
  try {
    const { data, info } = await sharp(bytes)
      .resize(FINGERPRINT_SAMPLE_WIDTH, FINGERPRINT_SAMPLE_HEIGHT, { fit: "fill" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return computeImageFingerprint({ rgba: data, width: info.width, height: info.height });
  } catch {
    return undefined;
  }
}

async function measureFromNetwork(url: string): Promise<PhotoFacts | null> {
  const whole = await fetchBinaryResource({ url, maxBytes: MAX_FINGERPRINT_BYTES, timeoutMs: MEASURE_TIMEOUT_MS });
  if (!whole.isOk) {
    const head = await fetchLeadingBytes({ url, maxBytes: LEADING_BYTES, timeoutMs: MEASURE_TIMEOUT_MS });
    return head.isOk ? readImageHeaderSize({ bytes: head.bytes, contentType: head.contentType }) : null;
  }
  const header = readImageHeaderSize({ bytes: whole.bytes.subarray(0, LEADING_BYTES), contentType: whole.contentType });
  if (header === null || header.format === "svg") {
    return header;
  }
  const fingerprint = await fingerprintBytes(whole.bytes);
  return fingerprint === undefined ? header : { ...header, fingerprint };
}

/*
  Every photo address a caller set in its drafts' params (imageSrc and its
  siblings), in order, once each.
*/
export function collectCallerPhotoUrls(drafts: NonNullable<CreateDraftInput["drafts"]>): string[] {
  const urls: string[] = [];
  function visit(value: unknown, key: string | null): void {
    if (typeof value === "string") {
      if (key !== null && /^(imageSrc|secondImageSrc|backgroundImageUrl|src)$/.test(key) && /^https:\/\//.test(value) && !urls.includes(value)) {
        urls.push(value);
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, null));
      return;
    }
    if (value !== null && typeof value === "object") {
      for (const [childKey, child] of Object.entries(value)) {
        visit(child, childKey);
      }
    }
  }
  for (const draft of drafts) {
    for (const section of draft.sections) {
      if ("params" in section) {
        visit(section.params, null);
      }
    }
  }
  return urls;
}

/*
  Measured facts (size, format and fingerprint) for the kit's photos and the
  caller's photos.
*/
export async function measureBrandPhotos({
  brandKit,
  callerPhotoUrls,
  measure = measureFromNetwork,
  nowMs = Date.now(),
}: {
  brandKit: BrandKit | null;
  callerPhotoUrls: readonly string[];
  measure?: MeasureImageHeader;
  nowMs?: number;
}): Promise<Map<string, PhotoFacts>> {
  const kitPhotos = (brandKit?.sourceImages ?? []).map((image) => image.url);
  const urls = [...new Set([...callerPhotoUrls, ...kitPhotos])].slice(0, MAX_MEASURED);
  const measured = await Promise.all(
    urls.map(async (url): Promise<[string, PhotoFacts | null]> => {
      const cached = factsCache.get(url);
      if (cached !== undefined && cached.expiresAtMs > nowMs) {
        return [url, cached.facts];
      }
      let facts: PhotoFacts | null = null;
      try {
        facts = await measure(url);
      } catch {
        facts = null;
      }
      factsCache.set(url, { facts, expiresAtMs: nowMs + FACTS_TTL_MS });
      return [url, facts];
    }),
  );
  return new Map(measured.flatMap(([url, facts]) => (facts === null ? [] : [[url, facts] as const])));
}

/*
  Width over height of every photo whose size is known, stored or measured.
*/
export function buildImageAspects({
  brandKit,
  imageFacts,
}: {
  brandKit: BrandKit | null;
  imageFacts: ReadonlyMap<string, PhotoFacts>;
}): Map<string, number> {
  const aspects = new Map<string, number>();
  for (const [url, facts] of imageFacts) {
    if (facts.width !== undefined && facts.height !== undefined && facts.width > 0 && facts.height > 0) {
      aspects.set(url, facts.width / facts.height);
    }
  }
  for (const image of brandKit?.sourceImages ?? []) {
    if (image.width !== undefined && image.height !== undefined && image.width > 0 && image.height > 0) {
      aspects.set(image.url, image.width / image.height);
    }
  }
  return aspects;
}

/*
  PLAIN BACKDROP. A product shot on a studio backdrop (batch 04's Allbirds
  shoes on white) is a small product and a lot of empty frame. Two readings
  have to agree before a photo counts as one:
  - its safe zone has a product box and no face, and the box leaves at
    least half the frame empty;
  - its fingerprint finds few pixels that stand out from the border color
    (subjectCoverage), no more than the product box itself covers. A busy
    scene or a flat lay of beans stands out almost everywhere.
  A photo with either reading missing is not counted.
*/
const PLAIN_BACKDROP_MAX_SUBJECT_AREA = 0.5;
const PLAIN_BACKDROP_MAX_COVERAGE = 0.35;
const PLAIN_BACKDROP_COVERAGE_SLACK = 0.05;

export function listPlainBackdropPhotos({
  imageFacts,
  safeZones,
}: {
  imageFacts: ReadonlyMap<string, PhotoFacts>;
  safeZones: ReadonlyMap<string, ImageSafeZone>;
}): Set<string> {
  const plain = new Set<string>();
  for (const [url, safeZone] of safeZones) {
    const fingerprint = imageFacts.get(url)?.fingerprint;
    const subject = safeZone.regions.subject;
    if (fingerprint === undefined || subject.length === 0 || safeZone.regions.faces.length > 0) continue;
    const left = Math.min(...subject.map((box) => box.x));
    const top = Math.min(...subject.map((box) => box.y));
    const right = Math.max(...subject.map((box) => box.x + box.width));
    const bottom = Math.max(...subject.map((box) => box.y + box.height));
    const area = (right - left) * (bottom - top);
    if (
      area <= PLAIN_BACKDROP_MAX_SUBJECT_AREA &&
      fingerprint.subjectCoverage <= PLAIN_BACKDROP_MAX_COVERAGE &&
      fingerprint.subjectCoverage <= area + PLAIN_BACKDROP_COVERAGE_SLACK
    ) {
      plain.add(url);
    }
  }
  return plain;
}
