import type { ImageAssignment, PageClassification } from "./classify-page";
import type { ImageCandidate, PageScrape } from "./page-scrape";

/*
  A logo is never the lead image of a page and never a hero photo.

  The reader (a model) sees a candidate's alt text, hints and size, and on real
  sites it labels a header wordmark or a logo-card og:image as the page's
  "lead". The pipeline then handed that image to the first hero section as its
  imageSrc. This module is the deterministic check that runs AFTER the reading
  and overrules it: it works out which candidates are marks rather than
  photographs, relabels any such assignment as "logo", and, when that leaves the
  page without a lead, promotes the largest content photo instead.

  Evidence used, in order of strength (each one alone is enough):
    - a known logo address (the caller's brand kit, or the page's own
      schema.org logo) matched on its normalized filename, so size suffixes,
      retina markers and a swapped extension still match
    - a logo, wordmark or brandmark word in the filename, alt, class or id
    - an SVG (photographs are never SVG; marks nearly always are)
    - an alt that is only the brand's own name
    - placement inside <nav>, or inside <header> when the image is small or wide
    - a wide, short strip (a horizontal lockup)
    - an og:image or favicon that is any of the above

  Transparency cannot be read from tag attributes, so a transparent PNG mark
  with a bland filename and no other signal is not caught here.
*/

const LOGO_WORD_PATTERN = /(^|[^a-z0-9])(logo|logos|wordmark|brandmark|lockup|monogram)(?![a-z])/i;

const MAX_MARK_HEIGHT = 160;
const MIN_WIDE_MARK_RATIO = 3.5;
const MAX_HEADER_MARK_WIDTH = 400;
const MIN_CONTENT_PHOTO_SIDE = 400;
const MIN_LEAD_SIDE = 100;

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split(/[?#]/)[0];
  }
}

function fileStemOf(url: string): string {
  const file = pathOf(url).split("/").pop() ?? "";
  return decodeURIComponent(file.replace(/\.[a-z0-9]{2,5}$/i, "")).toLowerCase();
}

/*
  The part of an address that survives a resize: host plus the filename with
  its size suffix, retina marker and extension removed. Two addresses with the
  same key are the same picture served at different sizes or formats.
*/
export function logoKeyOf(url: string): string {
  const stem = fileStemOf(url)
    .replace(/@\d+x$/, "")
    .replace(/[-_](\d{2,4}x\d{2,4}|\d{2,4}w|small|medium|large|thumb|thumbnail|sm|md|lg|2x|3x)$/, "")
    .replace(/[-_](\d{2,4}x\d{2,4}|\d{2,4}w)$/, "");
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    host = "";
  }
  return `${host}|${stem}`;
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function isBrandOnlyAlt({ alt, siteName }: { alt: string | undefined; siteName: string }): boolean {
  if (alt === undefined) return false;
  const normalizedAlt = normalizeName(alt);
  if (normalizedAlt.length === 0) return false;
  const names = new Set<string>();
  for (const name of [siteName, siteName.split(/[.|\-–—:]/)[0]]) {
    const normalized = normalizeName(name);
    if (normalized.length >= 2) names.add(normalized);
  }
  const hostLabel = normalizeName(siteName.replace(/^www\./, "").split(".")[0]);
  if (hostLabel.length >= 2) names.add(hostLabel);
  for (const name of names) {
    for (const suffix of ["", "home", "homepage", "logo", "logomark", "wordmark"]) {
      if (normalizedAlt === `${name}${suffix}`) return true;
    }
  }
  return false;
}

function areaOf(candidate: ImageCandidate): number {
  return candidate.width !== undefined && candidate.height !== undefined
    ? candidate.width * candidate.height
    : 0;
}

function isWideMark(candidate: ImageCandidate): boolean {
  const { width, height } = candidate;
  return (
    width !== undefined &&
    height !== undefined &&
    height <= MAX_MARK_HEIGHT &&
    width / height >= MIN_WIDE_MARK_RATIO
  );
}

function isKnownLarge(candidate: ImageCandidate): boolean {
  return (
    candidate.width !== undefined &&
    candidate.height !== undefined &&
    candidate.width >= MIN_CONTENT_PHOTO_SIDE &&
    candidate.height >= MIN_CONTENT_PHOTO_SIDE
  );
}

/*
  Every address the page itself, or the caller, calls a logo.
*/
function collectKnownLogoKeys({
  candidates,
  knownLogoUrls,
}: {
  candidates: ImageCandidate[];
  knownLogoUrls: string[];
}): Set<string> {
  const keys = new Set<string>();
  for (const url of knownLogoUrls) keys.add(logoKeyOf(url));
  for (const candidate of candidates) {
    if (candidate.hints.includes("logo-ish") && candidate.origin !== "og-image") {
      keys.add(logoKeyOf(candidate.sourceUrl));
    }
  }
  return keys;
}

export function isLogoCandidate({
  candidate,
  siteName,
  knownLogoKeys = new Set(),
}: {
  candidate: ImageCandidate;
  siteName: string;
  knownLogoKeys?: Set<string>;
}): boolean {
  if (candidate.origin === "link-icon") return true;
  if (knownLogoKeys.has(logoKeyOf(candidate.sourceUrl))) return true;
  if (candidate.hints.includes("logo-ish")) return true;
  if (LOGO_WORD_PATTERN.test(pathOf(candidate.sourceUrl))) return true;
  if (LOGO_WORD_PATTERN.test(candidate.alt ?? "")) return true;
  if (/\.svg$/i.test(pathOf(candidate.sourceUrl))) return true;
  if (!candidate.hints.includes("portrait-ish") && isBrandOnlyAlt({ alt: candidate.alt, siteName })) {
    return true;
  }
  if (candidate.hints.includes("in-nav") && !isKnownLarge(candidate)) return true;
  if (
    candidate.hints.includes("in-header") &&
    (isWideMark(candidate) ||
      (candidate.width !== undefined && candidate.width <= MAX_HEADER_MARK_WIDTH) ||
      (candidate.height !== undefined && candidate.height <= MAX_MARK_HEIGHT))
  ) {
    return true;
  }
  return isWideMark(candidate);
}

/*
  The ids of every candidate that is a mark rather than a photograph.
*/
export function findLogoCandidateIds({
  scrape,
  knownLogoUrls = [],
}: {
  scrape: PageScrape;
  knownLogoUrls?: string[];
}): Set<string> {
  const knownLogoKeys = collectKnownLogoKeys({
    candidates: scrape.imageCandidates,
    knownLogoUrls,
  });
  return new Set(
    scrape.imageCandidates
      .filter((candidate) =>
        isLogoCandidate({ candidate, siteName: scrape.siteName, knownLogoKeys }),
      )
      .map((candidate) => candidate.id),
  );
}

/*
  A map, diagram, chart, illustration or screenshot: an image, but not the
  photograph a lead should be. Read from the address and alt text only (no
  pixels on this path). Sea Wolf's page offered "Screen Shot 2018-09-18 at
  2.08.38 AM.png", a grey map of Seattle, as its og:image, and the fallback
  made it the email's hero because it came first.
*/
const GRAPHIC_WORD_PATTERN =
  /(^|[^a-z])(map|maps|mapa|diagram|chart|graph|infographic|illustration|illustrated|screen ?shot|screenshot|screencap|vector|clipart|drawing|floorplan|floor plan)(?![a-z])/i;

export function isGraphicCandidate(candidate: ImageCandidate): boolean {
  const address = decodeURIComponent(pathOf(candidate.sourceUrl)).replace(/[+_-]+/g, " ");
  if (/(^|\.)maps\.(googleapis|google|apple|mapbox)\.|staticmap/i.test(candidate.sourceUrl)) return true;
  return GRAPHIC_WORD_PATTERN.test(address) || GRAPHIC_WORD_PATTERN.test(candidate.alt ?? "");
}

/*
  Lead order for a fallback: photographs before graphics, then the larger,
  then the earlier on the page. A graphic still leads when nothing else is
  left.
*/
function compareLeadCandidates(left: ImageCandidate, right: ImageCandidate): number {
  return (
    Number(isGraphicCandidate(left)) - Number(isGraphicCandidate(right)) ||
    areaOf(right) - areaOf(left) ||
    left.documentOrder - right.documentOrder
  );
}

/*
  The largest photograph on the page that is not a mark, an icon or a speck.
  Known area wins; with no sizes at all, the earliest candidate does.
*/
function pickContentLead({
  candidates,
  logoIds,
  excludedIds,
}: {
  candidates: ImageCandidate[];
  logoIds: Set<string>;
  excludedIds: Set<string>;
}): ImageCandidate | undefined {
  const eligible = candidates.filter(
    (candidate) =>
      !logoIds.has(candidate.id) &&
      !excludedIds.has(candidate.id) &&
      candidate.origin !== "link-icon" &&
      !candidate.hints.includes("icon-ish") &&
      !candidate.hints.includes("small") &&
      (candidate.width === undefined || candidate.width >= MIN_LEAD_SIDE) &&
      (candidate.height === undefined || candidate.height >= MIN_LEAD_SIDE),
  );
  return [...eligible].sort(compareLeadCandidates)[0];
}

/*
  Overrule the reading's image roles with the logo evidence.

  - an assignment whose candidate is a mark becomes role "logo", whatever the
    reader called it
  - when no lead and no portrait remains, the largest assigned content image
    becomes the lead, and failing that the largest content photo on the page
*/
export function applyLogoGuard({
  classification,
  scrape,
  knownLogoUrls = [],
}: {
  classification: PageClassification;
  scrape: PageScrape;
  knownLogoUrls?: string[];
}): PageClassification {
  const logoIds = findLogoCandidateIds({ scrape, knownLogoUrls });
  const candidatesById = new Map(scrape.imageCandidates.map((candidate) => [candidate.id, candidate]));

  const images: ImageAssignment[] = classification.images.map((assignment) =>
    logoIds.has(assignment.candidateId) && assignment.role !== "logo" && assignment.role !== "portrait"
      ? { ...assignment, role: "logo" }
      : assignment,
  );

  /*
    Only repair a reading that picked images and lost its lead. A reader that
    assigned no image at all made that call deliberately, and stays honoured.
  */
  const hasLead = images.some((image) => image.role === "lead" || image.role === "portrait");
  if (images.length > 0 && !hasLead) {
    const supporting = images
      .filter((image) => image.role === "supporting")
      .map((image) => candidatesById.get(image.candidateId))
      .filter((candidate): candidate is ImageCandidate => candidate !== undefined)
      .sort(compareLeadCandidates)[0];
    const fromPage =
      supporting === undefined || isGraphicCandidate(supporting)
        ? pickContentLead({
            candidates: scrape.imageCandidates,
            logoIds,
            excludedIds: new Set(images.map((image) => image.candidateId)),
          })
        : undefined;
    /*
      A photograph elsewhere on the page beats a supporting graphic.
    */
    const promoted =
      supporting !== undefined && (fromPage === undefined || isGraphicCandidate(fromPage)) ? supporting : (fromPage ?? supporting);
    if (promoted !== undefined) {
      const existing = images.findIndex((image) => image.candidateId === promoted.id);
      if (existing >= 0) {
        images[existing] = { ...images[existing], role: "lead" };
      } else {
        images.push({ candidateId: promoted.id, role: "lead" });
      }
    }
  }

  return { ...classification, images };
}
