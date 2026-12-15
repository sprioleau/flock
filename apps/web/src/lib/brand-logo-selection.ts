/*
  Which logo file a document may use, and which variant reads on its band.

  Two defects this exists for:
  - A kit's logo can be a file that renders as nothing: a 0-byte favicon
    captured from an outage page, a non-image response, a 1-pixel stub. Every
    email built on it showed the logo's alt text.
  - A kit's logo can be the light version meant for a dark site header (cream
    on dark). Dropped onto a white email header it nearly disappears.

  Pure helpers only (no network, no DOM). Callers feed them the metadata the
  scan stored on the kit (URL, variant kind and the background a variant was
  drawn for) or a cached probe of the file.
*/

import { getWcagContrastRatio as getContrastRatio } from "@/lib/brand-kit-extraction/color-utils";

/*
  Smaller than this is not an image anyone can read: the smallest valid GIF
  is 35 bytes and a real logo, even a tiny SVG, is well past it.
*/
export const MIN_LOGO_BYTES = 64;

/*
  A logo needs at least this much WCAG contrast against the band it sits on
  (the threshold for large graphical objects).
*/
export const MIN_LOGO_CONTRAST = 3;

/*
  Representative ink for a logo drawn in light fills and one drawn in dark
  fills. The scan only classifies fills as light or dark, so contrast is
  judged against these.
*/
const LIGHT_INK_COLOR = "#ece4d6";
const DARK_INK_COLOR = "#222222";

/*
  What a probe or the stored metadata knows about a logo file. Every field
  is optional: unknown never rejects, only a known defect does.
*/
export interface LogoFileFacts {
  contentType?: string;
  byteLength?: number;
}

/*
  Is the file a favicon-class asset (.ico)? Favicons are tiny and blur at
  email logo size, so documents use them only when nothing else exists, and
  never when they are empty.
*/
export function isFaviconClassUrl(url: string): boolean {
  if (url.startsWith("data:")) {
    return /^data:image\/(?:x-icon|vnd\.microsoft\.icon)/i.test(url);
  }
  const path = url.split(/[?#]/)[0].toLowerCase();
  return path.endsWith(".ico");
}

/*
  False when the facts prove the file cannot render as a logo: not an image,
  empty, or too small to be one.
*/
export function isLogoFileUsable(facts: LogoFileFacts): boolean {
  const contentType = facts.contentType?.split(";")[0].trim().toLowerCase();
  if (contentType !== undefined && contentType.length > 0 && !contentType.startsWith("image/")) {
    return false;
  }
  if (facts.byteLength !== undefined && facts.byteLength < MIN_LOGO_BYTES) {
    return false;
  }
  return true;
}

/*
  Sort rank for a logo file: vector first, then lossless raster, other
  raster, favicon formats last. Stable ties keep the scan's own order.
*/
export function getLogoFormatRank(url: string): number {
  if (isFaviconClassUrl(url)) {
    return 3;
  }
  if (url.startsWith("data:image/svg+xml")) {
    return 0;
  }
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith(".svg")) {
    return 0;
  }
  if (path.endsWith(".png") || path.endsWith(".webp")) {
    return 1;
  }
  return 2;
}

/*
  The ink a variant is drawn in, from the background the scan says it was
  made for: a variant for a dark background is drawn light, and the reverse.
  Null when the scan could not tell.
*/
export type LogoInk = "light" | "dark";

export function readLogoInk(background: "light" | "dark" | undefined): LogoInk | null {
  if (background === "dark") {
    return "light";
  }
  if (background === "light") {
    return "dark";
  }
  return null;
}

function getInkContrast({ ink, bandColor }: { ink: LogoInk; bandColor: string }): number | null {
  return getContrastRatio({
    foreground: ink === "light" ? LIGHT_INK_COLOR : DARK_INK_COLOR,
    background: bandColor,
  });
}

/*
  Does a logo drawn in this ink read on this band? Unknown ink or an
  unparseable band reads as "yes": there is no evidence against it.
*/
export function doesLogoInkContrast({
  ink,
  bandColor,
}: {
  ink: LogoInk | null;
  bandColor: string;
}): boolean {
  if (ink === null) {
    return true;
  }
  const ratio = getInkContrast({ ink, bandColor });
  return ratio === null || ratio >= MIN_LOGO_CONTRAST;
}

export interface LogoCandidate {
  url: string;
  background?: "light" | "dark";
  /*
    Marks and site icons are not the full logo; they are never swapped in
    for the primary.
  */
  isMark?: boolean;
}

export type BandLogoChoice =
  | { kind: "logo"; candidate: LogoCandidate }
  | {
      kind: "none";
      /*
        The ink the best candidate is drawn in, so the caller can pick a band
        or a text color that works against it.
      */
      ink: LogoInk | null;
    };

/*
  Pick the logo that reads on a band. The primary (first candidate) wins when
  its ink is unknown or contrasts; otherwise the first full-logo variant
  whose known ink contrasts. When none does, say so.
*/
export function pickLogoForBand({
  candidates,
  bandColor,
}: {
  candidates: readonly LogoCandidate[];
  bandColor: string;
}): BandLogoChoice {
  const primary = candidates[0];
  if (primary === undefined) {
    return { kind: "none", ink: null };
  }
  const primaryInk = readLogoInk(primary.background);
  if (doesLogoInkContrast({ ink: primaryInk, bandColor })) {
    return { kind: "logo", candidate: primary };
  }
  const variant = candidates.slice(1).find((candidate) => {
    const ink = readLogoInk(candidate.background);
    return candidate.isMark !== true && ink !== null && doesLogoInkContrast({ ink, bandColor });
  });
  return variant === undefined ? { kind: "none", ink: primaryInk } : { kind: "logo", candidate: variant };
}

/*
  A band color the ink reads on: near-black for light ink, white for dark.
*/
export function getBandColorForInk(ink: LogoInk): string {
  return ink === "light" ? "#1a1a1a" : "#ffffff";
}

/*
  A readable text color for a band (brand-name fallback when no logo file
  reads on it).
*/
export function getTextColorForBand(bandColor: string): string {
  const onDark = getContrastRatio({ foreground: "#ffffff", background: bandColor });
  const onLight = getContrastRatio({ foreground: "#111111", background: bandColor });
  if (onDark === null || onLight === null) {
    return "#111111";
  }
  return onDark > onLight ? "#ffffff" : "#111111";
}
