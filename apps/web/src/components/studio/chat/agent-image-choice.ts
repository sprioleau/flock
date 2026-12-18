import {
  assessImageFit,
  getImageHasText,
  getIsOverlaySafe,
  type Block,
  type ImageBlock,
  type ImageSafeZone,
  type TextAlign,
} from "@flock/email-sdk";
import {
  canonicalImageKey,
  isCutoutImage,
  isLookalike,
  isSameShot,
  type ImageFingerprint,
} from "@/lib/image-fingerprint";

/*
  Which of the user's photos suits which slot of ONE email. The fill in
  agent-image-fill hands photos out in order; these rules break the ties:

  1. NO REPEATS THAT LOOK LIKE REPEATS. A photo that is the same shot as one
     already in the email (the same file at another size, a crop of it) or
     a lookalike of one (same palette, subject, angle and light) waits until
     every other photo is used. Product slots (sections that show a price)
     may sit beside lookalikes from other product slots: a shoe shop shows
     several shoes on one backdrop on purpose. They still never repeat a
     shot.
  2. A LOGO IS NOT A PHOTO. A logo-like image (a known logo address, an SVG,
     a file named for a logo, a transparent cut-out or a wordmark-wide strip)
     goes last in a photo slot and never under overlay type.
  3. TYPE OFF FACES. With people boxes known for a photo (see
     docs/proposals/face-aware-hero.md), an overlay hero prefers photos
     with nobody under the type, then photos with people to one side, which
     get their type set against the other side. The face boxes come from
     the photo's safe zone (lib/image-regions) when nothing else gave them.
  4. NO TYPE ON WORDS. A photo whose safe zone shows text baked into it (a
     poster, a banner with its own headline) goes last for an overlay hero,
     and a photo known to leave the text area free of faces and a main
     subject goes first.
  5. PHOTOS, NOT BLOBS. An image the analysis found is not a photograph (a
     flat color block, a gradient, a placeholder) is dropped from the pool
     whenever a real photo is available.
  6. CROPS THAT KEEP. A shaped or cropped slot prefers a photo its mask
     keeps whole (render/safe-zone in the SDK).
*/

/*
  A logo strip: at least this much wider than tall.
*/
export const WORDMARK_MIN_ASPECT = 3;

const LOGO_FILE_NAME = /(?:^|[^a-z])(?:logo|logos|logotype|wordmark|brandmark|lockup|favicon)(?:[^a-z]|$)/i;

/*
  A face or person in a photo, as fractions (0 to 1) of its width and height
  measured from the top left.
*/
export interface SubjectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageChoiceFacts {
  aspects?: ReadonlyMap<string, number>;
  fingerprints?: ReadonlyMap<string, ImageFingerprint>;
  /*
    Every address known to be the brand's logo (kit logo, its variants,
    library logos, the draft's own logo).
  */
  logoUrls?: readonly string[];
  subjects?: ReadonlyMap<string, readonly SubjectBox[]>;
  /*
    What each photo shows, by address: its alt text, library name or
    prompt (see lib/image-slot-match).
  */
  descriptions?: ReadonlyMap<string, string>;
  /*
    The brand's name: a photo described only by it names nothing.
  */
  brandName?: string;
  /*
    What one analysis of each photo found (text, faces, logo and subject
    boxes, size, whether it is a photo), by address.
  */
  safeZones?: ReadonlyMap<string, ImageSafeZone>;
}

/*
  The people in a photo for overlay placement: boxes given directly, else
  the faces of its safe zone.
*/
export function getPhotoSubjects({ facts, src }: { facts: ImageChoiceFacts; src: string }): readonly SubjectBox[] | undefined {
  const given = facts.subjects?.get(src);
  if (given !== undefined) return given;
  const faces = facts.safeZones?.get(src)?.regions.faces;
  return faces === undefined || faces.length === 0 ? undefined : faces;
}

/*
  0: the safe zone says a heading can sit on it. 1: unknown. 2: it carries
  words of its own (or faces or a main subject under the heading, or it is
  not a photo). Text weighs heaviest: 3.
*/
export function scoreOverlayRisk({ facts, src }: { facts: ImageChoiceFacts; src: string }): number {
  const safeZone = facts.safeZones?.get(src);
  if (safeZone === undefined) return 1;
  if (getImageHasText(safeZone)) return 3;
  return getIsOverlaySafe(safeZone) ? 0 : 2;
}

/*
  1 when this slot's mask or crop would cut text, a face or a logo of the
  photo however it slides, else 0.
*/
export function scoreCropClip({
  facts,
  src,
  slot,
}: {
  facts: ImageChoiceFacts;
  src: string;
  slot: ImageBlock["properties"];
}): number {
  const safeZone = facts.safeZones?.get(src);
  if (safeZone === undefined) return 0;
  return assessImageFit({ properties: { ...slot, src }, safeZone }).fit === "clips" ? 1 : 0;
}

/*
  Rule 5: drop images known not to be photos, unless that leaves nothing.
*/
export function keepRealPhotos({ facts, photos }: { facts: ImageChoiceFacts; photos: readonly string[] }): string[] {
  const real = photos.filter((src) => facts.safeZones?.get(src)?.isPhoto !== false);
  return real.length > 0 ? real : [...photos];
}

function fileNameOf(src: string): string {
  try {
    return decodeURIComponent(new URL(src).pathname.split("/").pop() ?? "");
  } catch {
    return src;
  }
}

export function isLogoLikeImage({ facts, src }: { facts: ImageChoiceFacts; src: string }): boolean {
  const key = canonicalImageKey(src);
  if ((facts.logoUrls ?? []).some((logo) => logo === src || canonicalImageKey(logo) === key)) return true;
  if (/^data:image\/svg/i.test(src)) return true;
  const fileName = fileNameOf(src);
  if (/\.svg$/i.test(fileName) || LOGO_FILE_NAME.test(fileName)) return true;
  const fingerprint = facts.fingerprints?.get(src);
  if (fingerprint !== undefined && isCutoutImage(fingerprint)) return true;
  const aspect = facts.aspects?.get(src);
  return aspect !== undefined && aspect >= WORDMARK_MIN_ASPECT;
}

export interface PlacedPhoto {
  src: string;
  isProductSlot: boolean;
}

/*
  0: nothing like it is in the email yet. 1: a lookalike is. 2: the same
  shot is. A product slot does not mind a lookalike from another product
  slot.
*/
export function scoreRepetition({
  facts,
  src,
  isProductSlot,
  placed,
}: {
  facts: ImageChoiceFacts;
  src: string;
  isProductSlot: boolean;
  placed: readonly PlacedPhoto[];
}): number {
  const key = canonicalImageKey(src);
  const fingerprint = facts.fingerprints?.get(src);
  let score = 0;
  for (const other of placed) {
    if (other.src === src || canonicalImageKey(other.src) === key) return 2;
    const otherFingerprint = facts.fingerprints?.get(other.src);
    if (fingerprint === undefined || otherFingerprint === undefined) continue;
    if (isSameShot(fingerprint, otherFingerprint)) return 2;
    if (isProductSlot && other.isProductSlot) continue;
    if (isLookalike(fingerprint, otherFingerprint)) score = 1;
  }
  return score;
}

/*
  A display price: a currency sign next to digits, or digits and a code.
*/
const PRICE_PATTERN = /[$€£¥]\s?\d|\d(?:[.,]\d{2})?\s?(?:usd|eur|gbp|cad|aud)\b/i;

function collectText(value: unknown, into: string[]): void {
  if (typeof value === "string") {
    into.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectText(item, into);
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) collectText(item, into);
  }
}

/*
  A section that sells things: its copy shows a price (a product card, a
  product grid). Its photos are a product set.
*/
export function isProductSection(children: readonly Block[]): boolean {
  const text: string[] = [];
  for (const block of children) {
    if (block.type === "text") collectText((block.properties as { text?: unknown }).text, text);
  }
  return PRICE_PATTERN.test(text.join(" "));
}

export interface OverlayPlacement {
  /*
    0: no known person where the type goes. 1: people to one side, the type
    moved against the other. 2: people in the middle, under the type.
  */
  faceRisk: number;
  textAlign: TextAlign;
  /*
    The half of the photo the type keeps to, when people take the other.
  */
  textSide?: "left" | "right";
  backgroundPosition: "center" | "center left" | "center right";
}

/*
  Where overlay type should sit on a photo with these people in it. The type
  runs across the middle of the section when centered, so a person whose box
  crosses the center band is under it; one wholly in one half leaves the
  other half free: the type is set left-aligned in a column on that side
  (see agent-image-fill), and the background is anchored to the person's
  side so a narrow phone crop keeps them in view instead of sliding them
  under the type.
*/
export const OVERLAY_CENTER_BAND = { start: 0.3, end: 0.7 } as const;

export function planOverlayPlacement(boxes: readonly SubjectBox[] | undefined): OverlayPlacement {
  const centered: OverlayPlacement = { faceRisk: 0, textAlign: "center", backgroundPosition: "center" };
  if (boxes === undefined || boxes.length === 0) return centered;
  const isAllRight = boxes.every((box) => box.x >= 0.5);
  const isAllLeft = boxes.every((box) => box.x + box.width <= 0.5);
  if (isAllRight) return { faceRisk: 1, textAlign: "left", textSide: "left", backgroundPosition: "center right" };
  if (isAllLeft) return { faceRisk: 1, textAlign: "left", textSide: "right", backgroundPosition: "center left" };
  const isClearOfCenter = boxes.every(
    (box) => box.x + box.width <= OVERLAY_CENTER_BAND.start || box.x >= OVERLAY_CENTER_BAND.end,
  );
  return isClearOfCenter ? centered : { ...centered, faceRisk: 2 };
}
