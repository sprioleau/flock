/*
  Deterministic site-identity extraction — logo, company name, social card.
  Pure head-first HTML parsing, NO LLM (owner decision: "the HTML <head> is
  AUTHORITATIVE — if the author included meta tags, those are the things
  they want to convey"). Runs on the already-fetched page; nothing here
  fetches anything.

  Logo priority ladder (first hit wins):
    1. <meta property="og:logo">
    2. JSON-LD Organization.logo (string | ImageObject)
    3. <link rel*="icon"> family — SVG assets preferred, then
       apple-touch-icon, then other icons by declared size
    4. Body fallback: header/nav/menu masthead scan for a logo-looking
       <img> (alt/class/src/id containing "logo") or inline <svg>; a bare
       first masthead image/svg is the last resort. Inline SVG is
       serialized and returned as a data: URI so it renders in an <img>.

  Company-name ladder: og:site_name → JSON-LD Organization.name → cleaned
  <title> ("CNN — Breaking News…" → "CNN").

  Social card: the og:image URL is captured as metadata — owner-explicit
  scope: the logo and the social-card URL only, never content images.

  Every emitted URL passes the same SSRF syntax guard as the page fetch, so
  a page can never plant a private-network URL on the brand-kit row.
*/

import { parseFragment, serializeOuter } from "parse5";
import type { BrandLogoVariant, BrandLogoVariantSource } from "@/lib/brand-kit";
import {
  classifySocialUrl,
  dedupeSocialLinks,
  type BrandSocialLink,
} from "@/lib/social-links";
import {
  decodeBasicEntities,
  findMetaContent,
  findPageTitle,
  findTags,
  getAttribute,
  resolveUrl,
} from "./html-utils";
import { getRelativeLuminance, normalizeCssColor } from "./color-utils";
import { validateUrlSyntax } from "./url-guard";

export interface SiteIdentity {
  /*
    Deterministically extracted company/site name, or null.
  */
  siteName: string | null;
  /*
    The brand logo: an absolute https(s) URL, or a `data:image/svg+xml`
    URI when the logo was an inline <svg> in the page's masthead.
  */
  logoUrl: string | null;
  /*
    Every distinct logo variant on the page, primary first (its `url` is
    exactly `logoUrl`), at most MAX_LOGO_VARIANTS. Empty when there is no
    logo. Additive: nothing about how `logoUrl` is chosen depends on it.
  */
  logoVariants: BrandLogoVariant[];
  /*
    Logos to try, in order, when `logoUrl` turns out not to render: the
    masthead logo when the page also declared one (a JSON-LD logo is often a
    stale theme asset that 404s).
  */
  logoFallbackUrls: string[];
  /*
    The best explicit link-rel icon, kept separately even when it is also the
    only usable logo fallback.
  */
  faviconUrl: string | null;
  /*
    og:image social-card URL — kit metadata only, never a harvested asset.
  */
  socialImageUrl: string | null;
  /*
    The brand's social profile links (item 26), at most one per platform.
    Ladder: JSON-LD Organization `sameAs` (canonical) → footer/nav anchor
    scan for known social domains → `twitter:site`/`twitter:creator` handles
    synthesized into x.com URLs. Share/intent URLs are never profiles.
  */
  socialLinks: BrandSocialLink[];
}

/*
  Inline SVGs beyond this many characters are decoration, not a logo.
*/
const MAX_INLINE_SVG_CHARS = 20_000;
/*
  Bound each masthead region so regex scans stay cheap on huge pages.
*/
const MAX_MASTHEAD_REGION_CHARS = 120_000;
const MAX_JSON_LD_BLOCKS = 8;
const MAX_TITLE_SEGMENT_CHARS = 60;

/*
  Resolve + SSRF-syntax-check a raw URL; null when unusable or blocked.
*/
function resolveGuardedUrl({ raw, baseUrl }: { raw: string | null; baseUrl: string }): string | null {
  if (raw === null || raw.length === 0) {
    return null;
  }
  const resolved = resolveUrl({ raw, baseUrl });
  if (resolved === null) {
    return null;
  }
  return validateUrlSyntax(resolved).isAllowed ? resolved : null;
}

/*
  ---------------------------------------------------------------------------
  JSON-LD (schema.org Organization)
  ---------------------------------------------------------------------------
*/

interface JsonLdOrganization {
  name: string | null;
  logo: string | null;
  /*
    Raw `sameAs` URLs (profile links on other sites) — classified later.
  */
  sameAsUrls: string[];
}

function isOrganizationType(typeValue: unknown): boolean {
  const types = Array.isArray(typeValue) ? typeValue : [typeValue];
  return types.some(
    (candidate) => typeof candidate === "string" && candidate.toLowerCase().includes("organization"),
  );
}

/*
  Pull a logo URL out of Organization.logo (string or ImageObject).
*/
function readJsonLdLogo(logoValue: unknown): string | null {
  if (typeof logoValue === "string" && logoValue.length > 0) {
    return logoValue;
  }
  if (typeof logoValue === "object" && logoValue !== null) {
    const url = (logoValue as Record<string, unknown>).url;
    if (typeof url === "string" && url.length > 0) {
      return url;
    }
  }
  return null;
}

/*
  Recursion guard for nested JSON-LD (typed nodes nest freely in practice).
*/
const MAX_JSON_LD_DEPTH = 5;

/*
  Flatten a parsed JSON-LD document into candidate typed nodes: arrays,
  @graph, AND nested node values — real-world markup embeds the Organization
  inside e.g. a WebPage's `publisher` (CNN does exactly this), so a
  top-level-only walk misses the canonical `sameAs`/logo/name.
*/
function flattenJsonLdNodes(parsed: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > MAX_JSON_LD_DEPTH) {
    return [];
  }
  if (Array.isArray(parsed)) {
    return parsed.flatMap((entry) => flattenJsonLdNodes(entry, depth + 1));
  }
  if (typeof parsed !== "object" || parsed === null) {
    return [];
  }
  const node = parsed as Record<string, unknown>;
  const nestedNodes = Object.values(node).flatMap((value) =>
    typeof value === "object" && value !== null ? flattenJsonLdNodes(value, depth + 1) : [],
  );
  return node["@type"] === undefined ? nestedNodes : [node, ...nestedNodes];
}

/*
  First schema.org Organization's name + logo across the page's JSON-LD.
*/
function extractJsonLdOrganization(html: string): JsonLdOrganization {
  const blocks =
    html.match(
      /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
    ) ?? [];
  const result: JsonLdOrganization = { name: null, logo: null, sameAsUrls: [] };
  for (const block of blocks.slice(0, MAX_JSON_LD_BLOCKS)) {
    const jsonText = block.replace(/^<script\b[^>]*>/i, "").replace(/<\/script>$/i, "");
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      continue; /* malformed JSON-LD — skip the block */
    }
    for (const node of flattenJsonLdNodes(parsed)) {
      if (!isOrganizationType(node["@type"])) {
        continue;
      }
      if (result.name === null && typeof node.name === "string" && node.name.length > 0) {
        result.name = decodeBasicEntities(node.name);
      }
      if (result.logo === null) {
        result.logo = readJsonLdLogo(node.logo);
      }
      const sameAs = node.sameAs;
      for (const candidate of Array.isArray(sameAs) ? sameAs : [sameAs]) {
        if (typeof candidate === "string" && candidate.length > 0) {
          result.sameAsUrls.push(candidate);
        }
      }
    }
  }
  return result;
}

/*
  ---------------------------------------------------------------------------
  <link rel*="icon"> ladder — SVG first, then apple-touch-icon, then size
  ---------------------------------------------------------------------------
*/

interface IconCandidate {
  href: string;
  isSvg: boolean;
  isAppleTouchIcon: boolean;
  declaredSize: number;
}

function parseDeclaredSize(sizesAttribute: string | null): number {
  const match = (sizesAttribute ?? "").match(/(\d+)x\d+/i);
  return match === null ? 0 : Number(match[1]);
}

/*
  Every <link rel*="icon"> on the page, best first (the ladder's order).
*/
function findSortedIconCandidates(html: string): IconCandidate[] {
  const candidates: IconCandidate[] = [];
  for (const tag of findTags({ html, tagName: "link" })) {
    const rel = (getAttribute({ tag, name: "rel" }) ?? "").toLowerCase();
    if (!rel.includes("icon")) {
      continue;
    }
    const href = getAttribute({ tag, name: "href" });
    if (href === null) {
      continue;
    }
    const type = (getAttribute({ tag, name: "type" }) ?? "").toLowerCase();
    const isSvg = type.includes("svg") || /\.svg(\?|#|$)/i.test(href);
    candidates.push({
      href,
      isSvg,
      isAppleTouchIcon: rel.includes("apple-touch-icon"),
      declaredSize: parseDeclaredSize(getAttribute({ tag, name: "sizes" })),
    });
  }
  /*
    SVG beats everything (scales cleanly); apple-touch-icon beats raster
    favicons (it's the largest raster the site ships); then declared size.
  */
  candidates.sort((a, b) => {
    if (a.isSvg !== b.isSvg) {
      return a.isSvg ? -1 : 1;
    }
    if (a.isAppleTouchIcon !== b.isAppleTouchIcon) {
      return a.isAppleTouchIcon ? -1 : 1;
    }
    return b.declaredSize - a.declaredSize;
  });
  return candidates;
}

function extractIconLogo({ html, baseUrl }: { html: string; baseUrl: string }): string | null {
  for (const candidate of findSortedIconCandidates(html)) {
    const resolved = resolveGuardedUrl({ raw: candidate.href, baseUrl });
    if (resolved !== null) {
      return resolved;
    }
  }
  return null;
}

/*
  ---------------------------------------------------------------------------
  Body fallback: masthead (header/nav/menu) scan
  ---------------------------------------------------------------------------
*/

/*
  The page's masthead-ish regions: <header>, <nav>, and *menu* containers.
*/
function findMastheadRegions(html: string): string[] {
  const regions: string[] = [];
  for (const pattern of [
    /<header\b[\s\S]*?<\/header>/gi,
    /<nav\b[\s\S]*?<\/nav>/gi,
    /<(?:div|section)\b[^>]*(?:class|id)\s*=\s*["'][^"']*(?:menu|masthead|navbar)[^"']*["'][^>]*>[\s\S]{0,4000}/gi,
    /*
      A header drawn with a div or section (class="header", "site-header"):
      the logo can sit after a long mega-menu, so the region runs on.
    */
    /<(?:div|section)\b[^>]*\bclass\s*=\s*["'](?:[^"']*\s)?(?:site-|page-|main-)?header\s*(?:\s[^"']*)?["'][^>]*>[\s\S]{0,120000}/gi,
  ]) {
    for (const match of html.match(pattern)?.slice(0, 2) ?? []) {
      regions.push(match.slice(0, MAX_MASTHEAD_REGION_CHARS));
    }
  }
  return regions;
}

function isLogoLookingImgTag(tag: string): boolean {
  const src = getAttribute({ tag, name: "src" }) ?? "";
  const alt = getAttribute({ tag, name: "alt" }) ?? "";
  const className = getAttribute({ tag, name: "class" }) ?? "";
  const id = getAttribute({ tag, name: "id" }) ?? "";
  const attributeHaystack = `${src} ${className} ${id}`.toLowerCase();
  /*
    Long alt sentences that merely mention "logo" are photos, not logos.
  */
  return attributeHaystack.includes("logo") || (alt.toLowerCase().includes("logo") && alt.length <= 50);
}

/*
  The opening tag + full markup of each inline <svg> in a region.
*/
function findInlineSvgs(region: string): string[] {
  return region.match(/<svg\b[\s\S]*?<\/svg>/gi) ?? [];
}

function isLogoLookingSvg(svgMarkup: string): boolean {
  const openingTag = svgMarkup.match(/^<svg\b[^>]*>/i)?.[0] ?? "";
  const labels = [
    getAttribute({ tag: openingTag, name: "class" }),
    getAttribute({ tag: openingTag, name: "id" }),
    getAttribute({ tag: openingTag, name: "aria-label" }),
    svgMarkup.match(/<title[^>]*>([\s\S]{0,120}?)<\/title>/i)?.[1],
  ];
  return labels.some((label) => label !== null && label !== undefined && label.toLowerCase().includes("logo"));
}

/*
  Serialize an inline SVG to a renderable data: URI (xmlns injected if missing).
*/
/*
  Inline SVG in a page is parsed as HTML, which forgives what an image
  cannot: an attribute with no value, a path left open, a lowercase
  viewbox. Parsing it the way the page did and writing it back out gives
  markup that also renders as a standalone image.
*/
function asWellFormedSvg(svgMarkup: string): string {
  const fragment = parseFragment(svgMarkup);
  const svg = fragment.childNodes.find((node) => node.nodeName === "svg");
  return svg === undefined ? svgMarkup : serializeOuter(svg);
}

function serializeInlineSvg(svgMarkup: string, maxChars: number = MAX_INLINE_SVG_CHARS): string | null {
  if (svgMarkup.length > maxChars) {
    return null; /* giant SVGs are illustrations, not logos */
  }
  const wellFormed = asWellFormedSvg(svgMarkup);
  const hasXmlns = /<svg\b[^>]*\bxmlns\s*=/i.test(wellFormed);
  const standalone = hasXmlns
    ? wellFormed
    : wellFormed.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `data:image/svg+xml;base64,${Buffer.from(standalone, "utf-8").toString("base64")}`;
}

/*
  Anchors in a masthead region that link to the site's home page.
*/
function findHomeLinks({ region, baseUrl }: { region: string; baseUrl: string }): string[] {
  const homeLinks: string[] = [];
  for (const anchorMarkup of region.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) ?? []) {
    const openingTag = anchorMarkup.match(/^<a\b[^>]*>/i)?.[0] ?? "";
    const href = getAttribute({ tag: openingTag, name: "href" });
    if (href !== null && isHomeHref({ href, baseUrl })) {
      homeLinks.push(anchorMarkup);
    }
  }
  return homeLinks;
}

function isHomeHref({ href, baseUrl }: { href: string; baseUrl: string }): boolean {
  try {
    const resolved = new URL(href, baseUrl);
    const base = new URL(baseUrl);
    const isSameSite = resolved.hostname.replace(/^www\./, "") === base.hostname.replace(/^www\./, "");
    return isSameSite && (resolved.pathname === "/" || resolved.pathname === "") && resolved.hash === "";
  } catch {
    return false;
  }
}

function readFirstImageOrSvg({
  region,
  baseUrl,
  maxSvgChars = MAX_INLINE_SVG_CHARS,
}: {
  region: string;
  baseUrl: string;
  maxSvgChars?: number;
}): string | null {
  const firstImg = findTags({ html: region, tagName: "img" })[0];
  if (firstImg !== undefined) {
    const resolved = resolveGuardedUrl({ raw: getAttribute({ tag: firstImg, name: "src" }), baseUrl });
    if (resolved !== null) {
      return resolved;
    }
  }
  const firstSvg = findInlineSvgs(region)[0];
  return firstSvg === undefined ? null : serializeInlineSvg(firstSvg, maxSvgChars);
}

/*
  The markup after each opening tag whose class or id names the logo, up to
  the next such tag, capped so a stray label never reaches the whole page.
*/
function findLogoWrappers(region: string): string[] {
  const wrappers: string[] = [];
  const pattern = /<(?!img\b|svg\b)[a-z][a-z0-9]*\b[^>]*\b(?:class|id)\s*=\s*["'][^"']*logo[^"']*["'][^>]*>/gi;
  for (const match of region.matchAll(pattern)) {
    const start = (match.index ?? 0) + match[0].length;
    wrappers.push(region.slice(start, start + MAX_LOGO_WRAPPER_CHARS));
  }
  return wrappers;
}

function removeButtons(region: string): string {
  return region.replace(/<button\b[\s\S]*?<\/button>/gi, "");
}

/*
  Scan the masthead for the brand logo: logo-hinted <img>/<svg> first, then
  the region's first image/svg (the masthead's leading image is almost
  always the logo).
*/
const MAX_LOGO_WRAPPER_CHARS = 80_000;
/*
  A detailed wordmark drawn as paths runs past the size that marks an
  unlabeled SVG as an illustration; inside an element labeled as the logo
  it is still the logo.
*/
const MAX_LABELED_LOGO_SVG_CHARS = 60_000;

function extractMastheadLogo({ html, baseUrl }: { html: string; baseUrl: string }): string | null {
  const regions = findMastheadRegions(html);
  /*
    Pass 1 — explicit "logo" hints, across all regions before any bare fallback.
  */
  for (const region of regions) {
    for (const tag of findTags({ html: region, tagName: "img" })) {
      if (isLogoLookingImgTag(tag)) {
        const resolved = resolveGuardedUrl({ raw: getAttribute({ tag, name: "src" }), baseUrl });
        if (resolved !== null) {
          return resolved;
        }
      }
    }
    for (const svgMarkup of findInlineSvgs(region)) {
      if (isLogoLookingSvg(svgMarkup)) {
        const serialized = serializeInlineSvg(svgMarkup);
        if (serialized !== null) {
          return serialized;
        }
      }
    }
    /*
      An unlabeled image or SVG inside an element labeled as the logo
      (<h1 class="header__logo"><svg …>), which often follows icon glyphs.
    */
    for (const wrapper of findLogoWrappers(region)) {
      const logo = readFirstImageOrSvg({ region: wrapper, baseUrl, maxSvgChars: MAX_LABELED_LOGO_SVG_CHARS });
      if (logo !== null) {
        return logo;
      }
    }
  }
  /*
    Pass 2 — the image or SVG inside the link back to the home page. Sites
    put the logo there even when nothing is labeled "logo".
  */
  for (const region of regions) {
    for (const anchorMarkup of findHomeLinks({ region, baseUrl })) {
      const logo = readFirstImageOrSvg({ region: anchorMarkup, baseUrl });
      if (logo !== null) {
        return logo;
      }
    }
  }
  /*
    Pass 3 — the masthead's first image, else its first inline SVG. Buttons
    are skipped: their icons are menu, close and cart glyphs, not the logo.
  */
  for (const region of regions.map(removeButtons)) {
    const logo = readFirstImageOrSvg({ region, baseUrl });
    if (logo !== null) {
      return logo;
    }
  }
  return null;
}

/*
  ---------------------------------------------------------------------------
  Logo variants — every distinct logo the page ships, not just the primary
  ---------------------------------------------------------------------------

  ADDITIVE to the ladder above: the primary is whatever that ladder chose,
  untouched, and is always the first variant. The others are collected from
  the same evidence the ladder reads (og:logo, JSON-LD, the masthead's logo /
  home-link images) plus the footer's home link or "logo"-labeled image and
  the site icons, then deduped and classified from what the page says about
  them: fill colors, the background they sit on, words in the file name, and
  where they were found. No guessing beyond that — a variant whose background
  the page does not reveal simply carries none.
*/

export const MAX_LOGO_VARIANTS = 6;
/*
  Site icons are marks; two (e.g. an SVG favicon and the apple-touch-icon)
  is plenty — the rest are the same symbol at other sizes.
*/
const MAX_ICON_VARIANTS = 2;
/*
  Raster favicons smaller than this are too small to use as a logo.
*/
const MIN_RASTER_ICON_SIZE = 96;
/*
  Width / height at or under this is a square-ish symbol, not a wordmark.
*/
const MAX_MARK_ASPECT_RATIO = 1.5;
/*
  Fill luminance thresholds: a logo drawn only in light fills is meant for a
  dark background, and the reverse.
*/
const LIGHT_FILL_MIN_LUMINANCE = 0.7;
const DARK_FILL_MAX_LUMINANCE = 0.4;

type LogoBackground = "light" | "dark";

interface LogoVariantCandidate {
  url: string;
  /*
    Same key = same logo (normalized URL, or whitespace-normalized SVG).
  */
  dedupeKey: string;
  source: BrandLogoVariantSource;
  background: LogoBackground | null;
  aspectRatio: number | null;
}

/*
  Query parameters that only resize or cache-bust an image.
*/
const NON_IDENTITY_QUERY_PARAMS = new Set([
  "v",
  "ver",
  "version",
  "w",
  "h",
  "width",
  "height",
  "q",
  "quality",
  "format",
  "fm",
  "auto",
  "fit",
  "crop",
  "dpr",
]);

function normalizeSvgMarkup(svgMarkup: string): string {
  return svgMarkup.replace(/>\s+</g, "><").replace(/\s+/g, " ").trim();
}

function decodeSvgDataUri(url: string): string | null {
  const match = url.match(/^data:image\/svg\+xml;base64,(.*)$/);
  return match === null ? null : Buffer.from(match[1], "base64").toString("utf-8");
}

function buildDedupeKey(url: string): string {
  const svgMarkup = decodeSvgDataUri(url);
  if (svgMarkup !== null) {
    /*
      Serialization may have injected xmlns — drop it so a page copy with and
      without it still match.
    */
    return `svg:${normalizeSvgMarkup(svgMarkup.replace(/\sxmlns="http:\/\/www\.w3\.org\/2000\/svg"/, ""))}`;
  }
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) {
      if (NON_IDENTITY_QUERY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = "";
    return `url:${parsed.toString()}`;
  } catch {
    return `url:${url}`;
  }
}

/*
  Class/id/style hints that the element (or its container) is a dark band or
  carries a light-on-dark logo.
*/
const DARK_CONTEXT_PATTERN =
  /(?:^|[\s_-])(?:dark|inverse|inverted|reversed?|negative|knockout|bg-black|bg-dark|text-white|bg-(?:gray|grey|neutral|slate|zinc|stone)-(?:8|9)\d\d)(?:$|[\s_-])/i;
/*
  File-name / label words that say "this logo is light, for dark backgrounds".
*/
const LIGHT_LOGO_NAME_PATTERN =
  /(?:^|[^a-z])(?:white|inverse|inverted|reversed?|negative|knockout|light)(?:[^a-z]|$)/i;
/*
  …and "this logo is dark, for light backgrounds".
*/
const DARK_LOGO_NAME_PATTERN = /(?:^|[^a-z])(?:black|dark)(?:[^a-z]|$)/i;

function readStyleColor({ style, property }: { style: string; property: string }): string | null {
  const match = style.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i"));
  return match === null ? null : parseColorToken(match[1]);
}

function parseColorToken(raw: string): string | null {
  const value = raw.trim().toLowerCase().replace(/\s*!important$/, "");
  if (value === "white") {
    return "#ffffff";
  }
  if (value === "black") {
    return "#000000";
  }
  return normalizeCssColor(value);
}

/*
  Does this opening tag say it is (or sits on) a dark band?
*/
function hasDarkContext(openingTag: string): boolean {
  const labels = `${getAttribute({ tag: openingTag, name: "class" }) ?? ""} ${getAttribute({ tag: openingTag, name: "id" }) ?? ""}`;
  if (DARK_CONTEXT_PATTERN.test(labels.trim())) {
    return true;
  }
  const style = getAttribute({ tag: openingTag, name: "style" }) ?? "";
  const background =
    readStyleColor({ style, property: "background-color" }) ?? readStyleColor({ style, property: "background" });
  const luminance = background === null ? null : getRelativeLuminance(background);
  return luminance !== null && luminance <= DARK_FILL_MAX_LUMINANCE / 2;
}

/*
  The background an inline SVG is drawn for, from its own fill colors.
  `currentColor` fills defer to the context (a dark band or a light text
  color on the svg/anchor); no explicit fills at all reveals nothing.
*/
export function readSvgBackground({ svgMarkup, contextTags }: { svgMarkup: string; contextTags: string[] }): LogoBackground | null {
  const fills = [...svgMarkup.matchAll(/\bfill\s*(?:=\s*["']|:\s*)([^"';>]+)/gi)].map((match) =>
    match[1].trim().toLowerCase(),
  );
  const luminances: number[] = [];
  let usesCurrentColor = false;
  for (const fill of fills) {
    if (fill === "none" || fill === "transparent" || fill.startsWith("url(")) {
      continue;
    }
    if (fill === "currentcolor" || fill === "inherit") {
      usesCurrentColor = true;
      continue;
    }
    const hex = parseColorToken(fill);
    const luminance = hex === null ? null : getRelativeLuminance(hex);
    if (luminance !== null) {
      luminances.push(luminance);
    }
  }
  if (luminances.length > 0 && !usesCurrentColor) {
    if (luminances.every((luminance) => luminance >= LIGHT_FILL_MIN_LUMINANCE)) {
      return "dark";
    }
    if (luminances.every((luminance) => luminance <= DARK_FILL_MAX_LUMINANCE)) {
      return "light";
    }
    return null;
  }
  if (usesCurrentColor) {
    for (const tag of contextTags) {
      const color = readStyleColor({ style: getAttribute({ tag, name: "style" }) ?? "", property: "color" });
      const luminance = color === null ? null : getRelativeLuminance(color);
      if (luminance !== null) {
        return luminance >= LIGHT_FILL_MIN_LUMINANCE ? "dark" : luminance <= DARK_FILL_MAX_LUMINANCE ? "light" : null;
      }
    }
    return contextTags.some(hasDarkContext) ? "dark" : null;
  }
  return null;
}

/*
  The background an <img> logo is made for: its file name / class / alt
  first ("logo-white.png"), then the container it sits in.
*/
function readImgBackground({ imgTag, contextTags }: { imgTag: string; contextTags: string[] }): LogoBackground | null {
  const src = getAttribute({ tag: imgTag, name: "src" }) ?? "";
  const fileName = src.split(/[?#]/)[0].split("/").pop() ?? "";
  const labels = [
    fileName,
    getAttribute({ tag: imgTag, name: "class" }) ?? "",
    getAttribute({ tag: imgTag, name: "id" }) ?? "",
    getAttribute({ tag: imgTag, name: "alt" }) ?? "",
  ].join(" ");
  if (LIGHT_LOGO_NAME_PATTERN.test(labels)) {
    return "dark";
  }
  if (DARK_LOGO_NAME_PATTERN.test(labels)) {
    return "light";
  }
  return contextTags.some(hasDarkContext) ? "dark" : null;
}

function readSvgAspectRatio(svgMarkup: string): number | null {
  const openingTag = svgMarkup.match(/^<svg\b[^>]*>/i)?.[0] ?? "";
  const viewBox = getAttribute({ tag: openingTag, name: "viewBox" })?.trim().split(/[\s,]+/).map(Number);
  if (viewBox !== undefined && viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
    return viewBox[2] / viewBox[3];
  }
  return readDeclaredAspectRatio(openingTag);
}

function readDeclaredAspectRatio(tag: string): number | null {
  const width = Number.parseFloat(getAttribute({ tag, name: "width" }) ?? "");
  const height = Number.parseFloat(getAttribute({ tag, name: "height" }) ?? "");
  return width > 0 && height > 0 ? width / height : null;
}

/*
  An inline SVG that only references a sprite (<use href="#logo">) renders
  nothing once lifted out of the page.
*/
function isSpriteOnlySvg(svgMarkup: string): boolean {
  return /<use\b/i.test(svgMarkup) && !/<(?:path|rect|circle|ellipse|polygon|polyline|line|text|image)\b/i.test(svgMarkup);
}

function buildImgCandidate({
  imgTag,
  baseUrl,
  source,
  contextTags,
}: {
  imgTag: string;
  baseUrl: string;
  source: BrandLogoVariantSource;
  contextTags: string[];
}): LogoVariantCandidate | null {
  const url = resolveGuardedUrl({ raw: getAttribute({ tag: imgTag, name: "src" }), baseUrl });
  if (url === null) {
    return null;
  }
  return {
    url,
    dedupeKey: buildDedupeKey(url),
    source,
    background: readImgBackground({ imgTag, contextTags }),
    aspectRatio: readDeclaredAspectRatio(imgTag),
  };
}

function buildSvgCandidate({
  svgMarkup,
  source,
  contextTags,
}: {
  svgMarkup: string;
  source: BrandLogoVariantSource;
  contextTags: string[];
}): LogoVariantCandidate | null {
  if (isSpriteOnlySvg(svgMarkup)) {
    return null;
  }
  const url = serializeInlineSvg(svgMarkup);
  if (url === null) {
    return null;
  }
  const openingTag = svgMarkup.match(/^<svg\b[^>]*>/i)?.[0] ?? "";
  return {
    url,
    dedupeKey: buildDedupeKey(url),
    source,
    background: readSvgBackground({ svgMarkup, contextTags: [openingTag, ...contextTags] }),
    aspectRatio: readSvgAspectRatio(svgMarkup),
  };
}

function openingTagOf(markup: string): string {
  return markup.match(/^<[a-z][^>]*>/i)?.[0] ?? "";
}

/*
  Logo candidates inside one masthead or footer region: "logo"-labeled
  images/SVGs and whatever sits in the link back to the home page. In the
  footer the "logo" label must be on the element's class/id/src — footers are
  full of partner, payment and award badges whose ALT text says "logo".
*/
function collectRegionCandidates({
  region,
  baseUrl,
  source,
}: {
  region: string;
  baseUrl: string;
  source: "header" | "footer";
}): LogoVariantCandidate[] {
  const regionTag = openingTagOf(region);
  const candidates: LogoVariantCandidate[] = [];
  const isLabeledLogoImg = (tag: string): boolean => {
    if (source === "header") {
      return isLogoLookingImgTag(tag);
    }
    const haystack = `${getAttribute({ tag, name: "src" }) ?? ""} ${getAttribute({ tag, name: "class" }) ?? ""} ${getAttribute({ tag, name: "id" }) ?? ""}`;
    return haystack.toLowerCase().includes("logo");
  };
  const isLabeledLogoSvg = (svgMarkup: string): boolean => {
    if (source === "header") {
      return isLogoLookingSvg(svgMarkup);
    }
    const openingTag = openingTagOf(svgMarkup);
    return `${getAttribute({ tag: openingTag, name: "class" }) ?? ""} ${getAttribute({ tag: openingTag, name: "id" }) ?? ""}`
      .toLowerCase()
      .includes("logo");
  };
  const regionWithoutButtons = removeButtons(region);
  for (const tag of findTags({ html: regionWithoutButtons, tagName: "img" })) {
    if (isLabeledLogoImg(tag)) {
      const candidate = buildImgCandidate({ imgTag: tag, baseUrl, source, contextTags: [regionTag] });
      if (candidate !== null) {
        candidates.push(candidate);
      }
    }
  }
  for (const svgMarkup of findInlineSvgs(regionWithoutButtons)) {
    if (isLabeledLogoSvg(svgMarkup)) {
      const candidate = buildSvgCandidate({ svgMarkup, source, contextTags: [regionTag] });
      if (candidate !== null) {
        candidates.push(candidate);
      }
    }
  }
  for (const anchorMarkup of findHomeLinks({ region: regionWithoutButtons, baseUrl })) {
    const contextTags = [openingTagOf(anchorMarkup), regionTag];
    for (const imgTag of findTags({ html: anchorMarkup, tagName: "img" })) {
      const candidate = buildImgCandidate({ imgTag, baseUrl, source, contextTags });
      if (candidate !== null) {
        candidates.push(candidate);
      }
    }
    for (const svgMarkup of findInlineSvgs(anchorMarkup)) {
      const candidate = buildSvgCandidate({ svgMarkup, source, contextTags });
      if (candidate !== null) {
        candidates.push(candidate);
      }
    }
  }
  return candidates;
}

/*
  Site icons worth keeping as marks: SVG icons, apple-touch-icons, and large
  raster icons — never a 16px favicon.ico.
*/
function collectIconCandidates({ html, baseUrl }: { html: string; baseUrl: string }): LogoVariantCandidate[] {
  const candidates: LogoVariantCandidate[] = [];
  for (const icon of findSortedIconCandidates(html)) {
    if (!icon.isSvg && !icon.isAppleTouchIcon && icon.declaredSize < MIN_RASTER_ICON_SIZE) {
      continue;
    }
    const url = resolveGuardedUrl({ raw: icon.href, baseUrl });
    if (url !== null) {
      candidates.push({ url, dedupeKey: buildDedupeKey(url), source: "icon", background: null, aspectRatio: 1 });
    }
  }
  return candidates;
}

/*
  The primary's own evidence: where the ladder found it, and its background
  when its markup or file name says so.
*/
function buildPrimaryCandidate({
  logoUrl,
  source,
}: {
  logoUrl: string;
  source: BrandLogoVariantSource;
}): LogoVariantCandidate {
  const svgMarkup = decodeSvgDataUri(logoUrl);
  return {
    url: logoUrl,
    dedupeKey: buildDedupeKey(logoUrl),
    source,
    background:
      svgMarkup !== null
        ? readSvgBackground({ svgMarkup, contextTags: [openingTagOf(svgMarkup)] })
        : readImgBackground({ imgTag: `<img src="${logoUrl.replace(/"/g, "&quot;")}">`, contextTags: [] }),
    aspectRatio: svgMarkup !== null ? readSvgAspectRatio(svgMarkup) : null,
  };
}

function classifyVariant({
  candidate,
  primaryBackground,
}: {
  candidate: LogoVariantCandidate;
  primaryBackground: LogoBackground;
}): BrandLogoVariant["kind"] {
  if (candidate.source === "icon") {
    return "mark";
  }
  if (candidate.background !== null && candidate.background !== primaryBackground) {
    return "inverse";
  }
  if (candidate.aspectRatio !== null && candidate.aspectRatio <= MAX_MARK_ASPECT_RATIO) {
    return "mark";
  }
  return candidate.source === "footer" ? "footer" : "wordmark";
}

function toVariant(candidate: LogoVariantCandidate, kind: BrandLogoVariant["kind"]): BrandLogoVariant {
  return {
    url: candidate.url,
    kind,
    ...(candidate.background === null ? {} : { background: candidate.background }),
    source: candidate.source,
  };
}

/*
  Every distinct logo variant, primary first, deduped and capped. The site
  icon keeps one slot even on a crowded page — it is the only square mark
  many sites ship.
*/
function extractLogoVariants({
  html,
  baseUrl,
  primary,
  ogLogoUrl,
  jsonLdLogoUrl,
}: {
  html: string;
  baseUrl: string;
  primary: { url: string; source: BrandLogoVariantSource } | null;
  ogLogoUrl: string | null;
  jsonLdLogoUrl: string | null;
}): BrandLogoVariant[] {
  const seenKeys = new Set<string>();
  const backgroundByKey = new Map<string, LogoBackground>();
  const keep = (candidates: LogoVariantCandidate[]): LogoVariantCandidate[] => {
    const kept: LogoVariantCandidate[] = [];
    for (const candidate of candidates) {
      if (candidate.background !== null && !backgroundByKey.has(candidate.dedupeKey)) {
        backgroundByKey.set(candidate.dedupeKey, candidate.background);
      }
      if (!seenKeys.has(candidate.dedupeKey)) {
        seenKeys.add(candidate.dedupeKey);
        kept.push(candidate);
      }
    }
    return kept;
  };

  const headOrBodyCandidates: LogoVariantCandidate[] = [
    ...(primary === null ? [] : [buildPrimaryCandidate({ logoUrl: primary.url, source: primary.source })]),
    ...[
      { url: ogLogoUrl, source: "og-logo" as const },
      { url: jsonLdLogoUrl, source: "json-ld" as const },
    ].flatMap(({ url, source }) =>
      url === null ? [] : [buildPrimaryCandidate({ logoUrl: url, source })],
    ),
    ...findMastheadRegions(html).flatMap((region) =>
      collectRegionCandidates({ region, baseUrl, source: "header" }),
    ),
    ...findFooterRegions(html).flatMap((region) =>
      collectRegionCandidates({ region, baseUrl, source: "footer" }),
    ),
  ];
  const keptBodyCandidates = keep(headOrBodyCandidates);
  const keptIconCandidates = keep(collectIconCandidates({ html, baseUrl })).slice(0, MAX_ICON_VARIANTS);

  /*
    A duplicate found elsewhere may know the background the first sighting
    did not (the header copy of a masthead SVG sits in a dark band).
  */
  const withBackground = (candidate: LogoVariantCandidate): LogoVariantCandidate => ({
    ...candidate,
    background: candidate.background ?? backgroundByKey.get(candidate.dedupeKey) ?? null,
  });
  const iconSlots = Math.min(keptIconCandidates.length, 1);
  const bodyVariants = keptBodyCandidates.slice(0, MAX_LOGO_VARIANTS - iconSlots).map(withBackground);
  const selected = [
    ...bodyVariants,
    ...keptIconCandidates.slice(0, MAX_LOGO_VARIANTS - bodyVariants.length),
  ];
  const primaryBackground = primary === null ? "light" : (selected[0]?.background ?? "light");
  return selected.map((candidate, index) =>
    toVariant(
      candidate,
      primary !== null && index === 0 ? "primary" : classifyVariant({ candidate, primaryBackground }),
    ),
  );
}

/*
  ---------------------------------------------------------------------------
  Social profile links (item 26)
  ---------------------------------------------------------------------------
*/

/*
  Footer regions complement the masthead for the anchor fallback scan.
*/
function findFooterRegions(html: string): string[] {
  return (html.match(/<footer\b[\s\S]*?<\/footer>/gi) ?? [])
    .slice(0, 2)
    .map((region) => region.slice(0, MAX_MASTHEAD_REGION_CHARS));
}

/*
  A Twitter/X handle as its profile URL, or null.

  `twitter:site` / `twitter:creator` are the ONE Open-Graph-family signal that
  actually encodes a social identity (OG itself has no property for profile
  links — see brand-kit-user-control §7.1). They carry a handle, not a URL, so
  this SYNTHESIZES `https://x.com/acme` — a mild departure from the module's
  "never invent a URL the brand didn't publish" stance, which is exactly why
  it sits LAST in the ladder: any published sameAs or footer anchor for X wins
  over a handle we turned into a link.

  Handle rules are Twitter's own: 1–15 characters, letters/digits/underscore.
*/
export function buildXProfileUrlFromHandle(rawHandle: string): string | null {
  const handle = rawHandle.trim().replace(/^@/, "");
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
    return null;
  }
  return `https://x.com/${handle}`;
}

/*
  Profile URLs synthesized from the page's twitter card handles (lowest rung).
*/
function extractTwitterHandleUrls(html: string): string[] {
  const handles = [
    findMetaContent({ html, key: "twitter:site" }),
    findMetaContent({ html, key: "twitter:creator" }),
  ];
  return handles.flatMap((handle) => {
    if (handle === null) {
      return [];
    }
    const url = buildXProfileUrlFromHandle(handle);
    return url === null ? [] : [url];
  });
}

/*
  The brand's social profile links. Ladder (first source per platform wins):
  1. JSON-LD Organization `sameAs` — the canonical, author-declared list.
  2. Anchors in footer/nav/header regions pointing at known social domains
     (share/intent chrome filtered by the classifier).
  3. `twitter:site` / `twitter:creator` handles, synthesized into x.com
     profile URLs — last, because it is the only rung that builds a URL the
     page never printed.
  Every kept URL passes the SSRF syntax guard; one link per platform.
*/
function extractSocialLinks({
  html,
  baseUrl,
  sameAsUrls,
}: {
  html: string;
  baseUrl: string;
  sameAsUrls: string[];
}): BrandSocialLink[] {
  const candidates: BrandSocialLink[] = [];
  const pushCandidate = (rawUrl: string): void => {
    const resolved = resolveGuardedUrl({ raw: rawUrl, baseUrl });
    if (resolved === null) {
      return;
    }
    const classified = classifySocialUrl(resolved);
    if (classified !== null && validateUrlSyntax(classified.url).isAllowed) {
      candidates.push(classified);
    }
  };
  /*
    Rung 1 — author-declared profiles.
  */
  for (const url of sameAsUrls) {
    pushCandidate(url);
  }
  /*
    Rung 2 — footer first (social rows live there), then masthead/nav.
  */
  for (const region of [...findFooterRegions(html), ...findMastheadRegions(html)]) {
    for (const anchorTag of findTags({ html: region, tagName: "a" })) {
      const href = getAttribute({ tag: anchorTag, name: "href" });
      if (href !== null) {
        pushCandidate(href);
      }
    }
  }
  /*
    Rung 3 — twitter card handles, synthesized. dedupeSocialLinks keeps the
    FIRST candidate per platform, so this only ever fills a gap.
  */
  for (const url of extractTwitterHandleUrls(html)) {
    pushCandidate(url);
  }
  return dedupeSocialLinks(candidates);
}

/*
  ---------------------------------------------------------------------------
  Company name
  ---------------------------------------------------------------------------
*/

/*
  Clean a <title> down to the brand segment: split on the first separator
  (em/en dash, pipe, bullet, colon-pair, or spaced hyphen) and keep the
  leading segment — "CNN — Breaking News, Latest News and Videos" → "CNN".
*/
export function cleanTitleToBrandName(title: string): string | null {
  const [firstSegment] = title.split(/\s*(?:—|–|\||·|•|::)\s*|\s+-\s+/);
  const cleaned = firstSegment.trim();
  if (cleaned.length === 0 || cleaned.length > MAX_TITLE_SEGMENT_CHARS) {
    return null;
  }
  return cleaned;
}

/*
  ---------------------------------------------------------------------------
  Entry point
  ---------------------------------------------------------------------------
*/

/*
  Extract the site's identity (name, logo, social card) — deterministic.
*/
export function extractSiteIdentity({
  html,
  baseUrl,
}: {
  html: string;
  baseUrl: string;
}): SiteIdentity {
  const organization = extractJsonLdOrganization(html);

  const faviconUrl = extractIconLogo({ html, baseUrl });
  /*
    The primary-logo ladder, unchanged; each rung is kept apart only so the
    variant list can say where the primary came from.
  */
  const ogLogoUrl = resolveGuardedUrl({ raw: findMetaContent({ html, key: "og:logo" }), baseUrl });
  const jsonLdLogoUrl = resolveGuardedUrl({ raw: organization.logo, baseUrl });
  const mastheadLogoUrl = extractMastheadLogo({ html, baseUrl });
  const primaryLogo: { url: string; source: BrandLogoVariantSource } | null =
    ogLogoUrl !== null
      ? { url: ogLogoUrl, source: "og-logo" }
      : jsonLdLogoUrl !== null
        ? { url: jsonLdLogoUrl, source: "json-ld" }
        : mastheadLogoUrl !== null
          ? { url: mastheadLogoUrl, source: "header" }
          : faviconUrl !== null
            ? { url: faviconUrl, source: "icon" }
            : null;
  const logoUrl = primaryLogo?.url ?? null;
  const logoFallbackUrls = mastheadLogoUrl !== null && mastheadLogoUrl !== logoUrl ? [mastheadLogoUrl] : [];
  const logoVariants = extractLogoVariants({ html, baseUrl, primary: primaryLogo, ogLogoUrl, jsonLdLogoUrl });

  const siteName =
    findMetaContent({ html, key: "og:site_name" }) ??
    organization.name ??
    (() => {
      const title = findPageTitle(html);
      return title === null ? null : cleanTitleToBrandName(title);
    })();

  const socialImageUrl = resolveGuardedUrl({
    raw: findMetaContent({ html, key: "og:image" }),
    baseUrl,
  });

  const socialLinks = extractSocialLinks({
    html,
    baseUrl,
    sameAsUrls: organization.sameAsUrls,
  });

  return { siteName, logoUrl, logoVariants, logoFallbackUrls, faviconUrl, socialImageUrl, socialLinks };
}
