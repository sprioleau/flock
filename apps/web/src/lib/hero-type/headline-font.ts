import { fetchGuardedImageBytes } from "@/lib/image-traits/read-campaign-image-traits";
import type { guardUrl } from "@/lib/brand-kit-extraction/url-guard";

/*
  THE FONT A HEADLINE IS SET IN, as a file the type renderer can read.

  Satori (next/og) reads TrueType, OpenType and WOFF, not WOFF2. The brand's
  web fonts come from the email itself (root.properties.webFonts, kept by the
  importer): a Google Fonts stylesheet or a font file. Google Fonts serves
  TrueType to a client that does not ask for WOFF2, so a family Google has is
  read even when the email names no file. Every address goes through the
  same SSRF guard as campaign images.

  Null when nothing loads: the caller then sets the type in the renderer's
  bundled sans, so a missing brand font never blocks the image.
*/

export interface HeadlineFont {
  family: string;
  weight: number;
  data: ArrayBuffer;
}

export interface WebFontSource {
  family: string;
  url: string;
  weight?: string;
}

type UrlGuard = typeof guardUrl;

const FONT_FILE = /\.(ttf|otf|woff)(?:$|[?#])/i;
const GOOGLE_STYLESHEET = /^https:\/\/fonts\.googleapis\.com\/css2?\?/i;
/*
  A desktop agent with no WOFF2 support: Google answers with TrueType.
*/
const TRUETYPE_USER_AGENT = "Mozilla/5.0 (Windows NT 6.1) AppleWebKit/534.30 (KHTML, like Gecko) Safari/534.30";

function sameFamily(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function coversBasicLatin(range: string): boolean {
  return range.split(",").some((part) => {
    const [start, end] = part.trim().replace(/^U\+/i, "").split("-").map((value) => Number.parseInt(value.replace(/\?/g, "0"), 16));
    return start !== undefined && start <= 0x41 && (end ?? start) >= 0x7a;
  });
}

/*
  The font-face URLs in a stylesheet with their weights, closest to the
  wanted weight first. WOFF2 sources are left out.
*/
export function readStylesheetFaces({ css, family, weight }: { css: string; family: string; weight: number }): { url: string; weight: number }[] {
  const faces: { url: string; weight: number }[] = [];
  for (const block of css.match(/@font-face\s*{[^}]*}/gi) ?? []) {
    const blockFamily = /font-family\s*:\s*['"]?([^;'"]+)['"]?/i.exec(block)?.[1];
    if (blockFamily === undefined || !sameFamily(blockFamily, family)) continue;
    if (/font-style\s*:\s*italic/i.test(block)) continue;
    const faceWeight = Number(/font-weight\s*:\s*(\d{3})/i.exec(block)?.[1] ?? "400");
    /*
      Google splits a family into per-script files; only the one covering
      basic Latin can set a headline in English.
    */
    const range = /unicode-range\s*:\s*([^;}]+)/i.exec(block)?.[1];
    if (range !== undefined && !coversBasicLatin(range)) continue;
    for (const match of block.matchAll(/url\(\s*['"]?([^)'"]+)['"]?\s*\)\s*(?:format\(\s*['"]?([a-z0-9-]+)['"]?\s*\))?/gi)) {
      const url = match[1]!;
      const format = (match[2] ?? "").toLowerCase();
      if (format === "woff2" || /\.woff2(?:$|[?#])/i.test(url)) continue;
      faces.push({ url, weight: faceWeight });
    }
  }
  return faces.sort((a, b) => Math.abs(a.weight - weight) - Math.abs(b.weight - weight));
}

function googleStylesheetUrl({ family, weight }: { family: string; weight: number }): string {
  return `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replaceAll("%20", "+")}:wght@${weight}&display=swap`;
}

async function readFontFile({ url, fetchImpl, guard }: { url: string; fetchImpl: typeof fetch; guard: UrlGuard }): Promise<ArrayBuffer | null> {
  const bytes = await fetchGuardedImageBytes({
    url,
    fetchImpl,
    guard,
    isAcceptedType: (type) => type.startsWith("font/") || type.startsWith("application/") || type.startsWith("binary/"),
  });
  if (bytes === null || bytes.byteLength < 1000) return null;
  /*
    WOFF2 sent under a plain URL: Satori cannot read it.
  */
  if (bytes.subarray(0, 4).toString("latin1") === "wOF2") return null;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function readFromStylesheet({
  url,
  family,
  weight,
  fetchImpl,
  guard,
}: {
  url: string;
  family: string;
  weight: number;
  fetchImpl: typeof fetch;
  guard: UrlGuard;
}): Promise<HeadlineFont | null> {
  const css = await fetchGuardedImageBytes({
    url,
    fetchImpl,
    guard,
    isAcceptedType: (type) => type.startsWith("text/css"),
    headers: { "User-Agent": TRUETYPE_USER_AGENT },
  });
  if (css === null) return null;
  for (const face of readStylesheetFaces({ css: css.toString("utf8"), family, weight }).slice(0, 2)) {
    const data = await readFontFile({ url: new URL(face.url, url).toString(), fetchImpl, guard });
    if (data !== null) return { family, weight: face.weight, data };
  }
  return null;
}

export async function loadHeadlineFont({
  family,
  webFonts,
  weight = 400,
  fetchImpl = fetch,
  guard,
}: {
  family: string | null;
  webFonts: readonly WebFontSource[];
  weight?: number;
  fetchImpl?: typeof fetch;
  guard?: UrlGuard;
}): Promise<HeadlineFont | null> {
  const guardFn = guard ?? (await import("@/lib/brand-kit-extraction/url-guard")).guardUrl;
  const wanted = family ?? webFonts[0]?.family ?? null;
  if (wanted === null) return null;
  const sources = webFonts.filter((font) => sameFamily(font.family, wanted));
  for (const source of sources) {
    if (GOOGLE_STYLESHEET.test(source.url)) {
      const font = await readFromStylesheet({ url: source.url, family: wanted, weight, fetchImpl, guard: guardFn });
      if (font !== null) return font;
    } else if (FONT_FILE.test(source.url)) {
      const data = await readFontFile({ url: source.url, fetchImpl, guard: guardFn });
      if (data !== null) return { family: wanted, weight: Number(source.weight ?? weight) || weight, data };
    }
  }
  return readFromStylesheet({ url: googleStylesheetUrl({ family: wanted, weight }), family: wanted, weight, fetchImpl, guard: guardFn });
}
