import type { ImageCandidate } from "@/lib/content-ingestion/page-scrape";

/*
  Pure helpers that turn a page's raw image candidates into a short, varied
  sample. A storefront homepage repeats one product grid many times over, so
  ranking by size and alt text alone filled every slot with near-identical
  tiles (five bean piles, five coffee labels) while the hero, team and recipe
  photos on the same page went unused. Three ideas fix that:

  - collapse the same picture served at several sizes into one candidate
  - group candidates into visual families (same folder and same shape)
  - take the best of each strong family first, then fill from the rest
*/

/*
  Anything wider or taller than this ratio is a strip: wave dividers, ticker
  bands and ribbon graphics. Real heroes stay well under it.
*/
const MAX_PHOTO_ASPECT_RATIO = 3.5;

/*
  A candidate whose shortest known edge reaches this can lead a family.
*/
const STRONG_SHORTEST_EDGE = 400;

/*
  Email renders at 600px wide, so 1200px covers 2x screens. Larger files
  only risk the byte caps on rehosting and the model's image budget.
*/
export const EMAIL_IMAGE_TARGET_WIDTH = 1200;

/*
  Spacers and placeholders, plus brand marks named without the word "logo"
  (a symbol, wordmark or monogram file). Marks belong to the logo slot.
*/
const NON_PHOTO_PATH_PATTERN =
  /(?:^|[/_.-])(?:blank|spacer|pixel|placeholder|transparent|1x1|spinner|symbol|wordmark|monogram|brandmark)(?:[/_.-]|$)/i;

const TRACKING_URL_PATTERN =
  /(?:facebook\.com\/tr|google-analytics\.com|googletagmanager\.com|doubleclick\.net|bat\.bing\.com|analytics\.|\/pixel(?:\.gif|\?|$)|\/beacon)/i;

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

export function isShopifyImageUrl(url: URL): boolean {
  return url.hostname === "cdn.shopify.com" || url.pathname.startsWith("/cdn/shop/");
}

/*
  Strips, spacers and tracking beacons are never photos, whatever their alt
  text says. Logos and icons are filtered separately because the logo has
  its own home in the kit.
*/
export function isNonPhotoCandidate(candidate: ImageCandidate): boolean {
  const url = parseUrl(candidate.sourceUrl);
  if (url === null) {
    return true;
  }
  if (TRACKING_URL_PATTERN.test(`${url.hostname}${url.pathname}`)) {
    return true;
  }
  const fileName = url.pathname.split("/").pop() ?? "";
  if (NON_PHOTO_PATH_PATTERN.test(`/${decodeURIComponent(fileName)}`)) {
    return true;
  }
  if (candidate.width !== undefined && candidate.height !== undefined) {
    const ratio = Math.max(candidate.width, candidate.height) / Math.min(candidate.width, candidate.height);
    if (ratio > MAX_PHOTO_ASPECT_RATIO) {
      return true;
    }
  }
  return false;
}

/*
  One key per picture, not per rendition: Shopify serves the same file at
  `?width=300` and `?width=1946`, and its older `_450x` file suffix does the
  same. A wrapped image proxy keeps its `url` parameter because that is the
  picture's identity there.
*/
export function getCanonicalImageKey(sourceUrl: string): string {
  const url = parseUrl(sourceUrl);
  if (url === null) {
    return sourceUrl;
  }
  const pathname = url.pathname.replace(/_(?:\d+x\d*|\d*x\d+|small|medium|large|grande|master)(?=(?:@\dx)?\.[a-z0-9]+$)/i, "");
  const wrapped = url.searchParams.get("url");
  return `${url.host}${pathname}${wrapped === null ? "" : `?url=${wrapped}`}`.toLowerCase();
}

function getArea(candidate: ImageCandidate): number {
  return (candidate.width ?? 0) * (candidate.height ?? 0);
}

/*
  Keep one candidate per picture: the largest rendition wins, carrying any
  alt text or heading a smaller sighting had.
*/
export function dedupeRenditions(candidates: ImageCandidate[]): ImageCandidate[] {
  const byKey = new Map<string, ImageCandidate>();
  for (const candidate of candidates) {
    const key = getCanonicalImageKey(candidate.sourceUrl);
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, candidate);
      continue;
    }
    const [larger, smaller] = getArea(candidate) > getArea(existing) ? [candidate, existing] : [existing, candidate];
    byKey.set(key, {
      ...larger,
      documentOrder: Math.min(larger.documentOrder, smaller.documentOrder),
      ...(larger.alt === undefined && smaller.alt !== undefined ? { alt: smaller.alt } : {}),
      ...(larger.nearestHeading === undefined && smaller.nearestHeading !== undefined
        ? { nearestHeading: smaller.nearestHeading }
        : {}),
    });
  }
  return [...byKey.values()];
}

/*
  A visual family: pictures from the same folder with the same shape are, on
  real storefronts, the tiles of one grid. Unknown dimensions get their own
  family per folder so they never merge with a measured grid.
*/
export function getVisualFamilyKey(candidate: ImageCandidate): string {
  const url = parseUrl(candidate.sourceUrl);
  const folder = url === null ? "" : `${url.host}${url.pathname.slice(0, url.pathname.lastIndexOf("/"))}`;
  if (candidate.width === undefined || candidate.height === undefined) {
    return `${folder}|unknown`;
  }
  const aspectBucket = Math.round(Math.log(candidate.width / candidate.height) / 0.1);
  return `${folder}|${aspectBucket}`;
}

export function isStrongCandidate(candidate: ImageCandidate): boolean {
  return (
    candidate.width !== undefined &&
    candidate.height !== undefined &&
    Math.min(candidate.width, candidate.height) >= STRONG_SHORTEST_EDGE
  );
}

function normalizeAlt(alt: string | undefined): string | null {
  const normalized = alt?.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
  return normalized.length === 0 ? null : normalized;
}

/*
  Order already-scored candidates for variety. Pass one takes the best strong
  candidate of each family. Pass two fills by score, skipping a second shot
  of a product already chosen (same alt text). Pass three admits those
  repeats last, so a one-product page still returns what it has.
*/
export function orderForVariety(scoredCandidates: ImageCandidate[]): ImageCandidate[] {
  const ordered: ImageCandidate[] = [];
  const chosen = new Set<ImageCandidate>();
  const chosenAlts = new Set<string>();
  const seenFamilies = new Set<string>();
  function take(candidate: ImageCandidate): void {
    ordered.push(candidate);
    chosen.add(candidate);
    const alt = normalizeAlt(candidate.alt);
    if (alt !== null) {
      chosenAlts.add(alt);
    }
  }
  for (const candidate of scoredCandidates) {
    const family = getVisualFamilyKey(candidate);
    if (isStrongCandidate(candidate) && !seenFamilies.has(family)) {
      seenFamilies.add(family);
      take(candidate);
    }
  }
  for (const candidate of scoredCandidates) {
    const alt = normalizeAlt(candidate.alt);
    if (!chosen.has(candidate) && (alt === null || !chosenAlts.has(alt))) {
      take(candidate);
    }
  }
  for (const candidate of scoredCandidates) {
    if (!chosen.has(candidate)) {
      take(candidate);
    }
  }
  return ordered;
}

export function countStrongFamilies(candidates: ImageCandidate[]): number {
  return new Set(candidates.filter(isStrongCandidate).map(getVisualFamilyKey)).size;
}

/*
  Ask Shopify's image CDN for an email-sized rendition instead of a 4800px
  original that would blow the 750 KB rehost cap. A height parameter scales
  with the width so a cropped rendition keeps its shape, and the reported
  dimensions follow. Other hosts are left exactly as the page wrote them.
*/
export function toEmailSizedCandidate(candidate: ImageCandidate): ImageCandidate {
  const url = parseUrl(candidate.sourceUrl);
  if (url === null || !isShopifyImageUrl(url)) {
    return candidate;
  }
  const widthParam = Number(url.searchParams.get("width"));
  const currentWidth = widthParam > 0 ? widthParam : candidate.width;
  if (currentWidth === undefined || currentWidth <= EMAIL_IMAGE_TARGET_WIDTH) {
    return candidate;
  }
  const scale = EMAIL_IMAGE_TARGET_WIDTH / currentWidth;
  url.searchParams.set("width", String(EMAIL_IMAGE_TARGET_WIDTH));
  const heightParam = Number(url.searchParams.get("height"));
  if (heightParam > 0) {
    url.searchParams.set("height", String(Math.round(heightParam * scale)));
  }
  const sizeScale =
    candidate.width === undefined ? null : EMAIL_IMAGE_TARGET_WIDTH / candidate.width;
  return {
    ...candidate,
    sourceUrl: url.toString(),
    ...(sizeScale !== null && sizeScale < 1 && candidate.height !== undefined
      ? { width: EMAIL_IMAGE_TARGET_WIDTH, height: Math.round(candidate.height * sizeScale) }
      : {}),
  };
}
