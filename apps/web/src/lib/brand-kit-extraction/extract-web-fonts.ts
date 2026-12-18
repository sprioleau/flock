import { webFontSchema } from "@flock/email-sdk";
import type { BrandWebFont, BrandWebFontRole } from "@/lib/brand-kit-web-fonts";
import { findTags, getAttribute, resolveUrl } from "./html-utils";

/*
  The brand web fonts a scraped page loads from a PUBLIC font service, for
  the kit's `webFonts` (lib/brand-kit-web-fonts.ts). Deterministic, no
  fetching: it reads the page's links, its inline CSS and the stylesheet
  text harvest.ts already fetched.

  Only Google Fonts (fonts.googleapis.com/css and /css2) and Bunny Fonts
  (fonts.bunny.net/css) count. Their stylesheets are public and licensed
  for any site, an email included. Adobe Typekit and self-hosted font files
  are licensed per domain, so they are never recorded.

  A hosted family is recorded only when it is the page's heading or body
  font: rendered h1–h3 and the most-used rendered font when a browser saw
  the page, otherwise the CSS rules for h1–h3 and for html/body. Headings
  that set no font of their own inherit the body's. The address is
  narrowed to that one family, so the email loads nothing else.
*/

const MAX_RECORDED_WEB_FONTS = 2;

export interface RenderedFontEvidence {
  elements: ReadonlyArray<{ tag: string; fontFamily: string }>;
  fonts: ReadonlyArray<{ family: string; count: number }>;
}

interface HostedFamily {
  /*
    The family as the service names it ("Poppins", "open-sans").
  */
  serviceName: string;
  /*
    The address that loads only this family.
  */
  url: string;
}

function normalizeFamilyKey(family: string): string {
  return family.toLowerCase().replace(/[\s+_-]+/g, "");
}

function stripQuotes(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, "").trim();
}

function decodeQueryValue(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value.replace(/\+/g, " ");
  }
}

function encodeFamilySpec(spec: string): string {
  return spec.replace(/ /g, "+");
}

/*
  The families one font-service stylesheet address loads, each with an
  address narrowed to it. Empty for any other address.
*/
function readHostedFamilies(rawUrl: string): HostedFamily[] {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return [];
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return [];
  }
  const isGoogle = parsed.hostname === "fonts.googleapis.com";
  const isBunny = parsed.hostname === "fonts.bunny.net";
  if (!isGoogle && !isBunny) {
    return [];
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  if (path !== "/css" && path !== "/css2") {
    return [];
  }
  const query = rawUrl.includes("?") ? rawUrl.slice(rawUrl.indexOf("?") + 1).split("#")[0]! : "";
  const familyValues = query
    .split("&")
    .filter((pair) => pair.toLowerCase().startsWith("family="))
    .map((pair) => decodeQueryValue(pair.slice("family=".length)));
  const origin = `https://${parsed.hostname}${path}`;
  const families: HostedFamily[] = [];
  for (const value of familyValues) {
    /*
      css2 repeats `family=`; css (v1) and Bunny join families with "|".
    */
    const specs = path === "/css2" ? [value] : value.split("|");
    for (const spec of specs) {
      const trimmed = spec.trim();
      const serviceName = trimmed.split(":")[0]?.trim() ?? "";
      if (serviceName.length === 0) {
        continue;
      }
      families.push({ serviceName, url: `${origin}?family=${encodeFamilySpec(trimmed)}&display=swap` });
    }
  }
  return families;
}

/*
  Every font-service stylesheet the page links or @imports.
*/
function findHostedFamilies({ html, baseUrl, css }: { html: string; baseUrl: string; css: string }): HostedFamily[] {
  const addresses: string[] = [];
  for (const tag of findTags({ html, tagName: "link" })) {
    const href = getAttribute({ tag, name: "href" });
    const resolved = href === null ? null : resolveUrl({ raw: href, baseUrl });
    if (resolved !== null) {
      addresses.push(resolved);
    }
  }
  for (const match of css.matchAll(/@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)/gi)) {
    const resolved = resolveUrl({ raw: match[1]!, baseUrl });
    if (resolved !== null) {
      addresses.push(resolved);
    }
  }
  return addresses.flatMap(readHostedFamilies);
}

/*
  The first family of a font-family value, with var(--x) followed to the
  custom property's own value.
*/
function firstFamily({ value, variables }: { value: string; variables: Map<string, string> }): string | null {
  let current = value.trim();
  for (let depth = 0; depth < 4; depth += 1) {
    const variable = /^var\(\s*(--[\w-]+)\s*(?:,([^)]*))?\)/.exec(current);
    if (variable === null) {
      break;
    }
    current = variables.get(variable[1]!) ?? variable[2] ?? "";
  }
  const family = stripQuotes(current.split(",")[0] ?? "");
  return family.length === 0 ? null : family;
}

/*
  The heading and body families the page's CSS sets: rules on h1–h3, and
  rules on html or body. The last matching rule wins, as in the cascade.
*/
function readCssRoleFamilies(css: string): Partial<Record<BrandWebFontRole, string>> {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const variables = new Map<string, string>();
  for (const match of withoutComments.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) {
    variables.set(match[1]!, match[2]!.trim());
  }
  const roles: Partial<Record<BrandWebFontRole, string>> = {};
  for (const rule of withoutComments.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const selector = rule[1]!;
    const declaration = /(?:^|[;\s])font-family\s*:\s*([^;}]+)/i.exec(rule[2]!);
    if (declaration === null) {
      continue;
    }
    const family = firstFamily({ value: declaration[1]!, variables });
    if (family === null) {
      continue;
    }
    const selectors = selector.split(",").map((entry) => entry.trim());
    if (selectors.some((entry) => /(?:^|[\s>+~])h[1-3](?![\w-])/i.test(entry))) {
      roles.heading = family;
    }
    if (selectors.some((entry) => /^(?:html|body|:root)$/i.test(entry))) {
      roles.body = family;
    }
  }
  return roles;
}

function readRenderedRoleFamilies(rendered: RenderedFontEvidence): Partial<Record<BrandWebFontRole, string>> {
  const roles: Partial<Record<BrandWebFontRole, string>> = {};
  const heading = rendered.elements.find((element) => /^h[1-3]$/i.test(element.tag));
  const headingFamily = heading === undefined ? null : stripQuotes(heading.fontFamily.split(",")[0] ?? "");
  if (headingFamily !== null && headingFamily.length > 0) {
    roles.heading = headingFamily;
  }
  const body = [...rendered.fonts].sort((left, right) => right.count - left.count)[0];
  const bodyFamily = body === undefined ? null : stripQuotes(body.family.split(",")[0] ?? "");
  if (bodyFamily !== null && bodyFamily.length > 0) {
    roles.body = bodyFamily;
  }
  return roles;
}

function readInlineCss(html: string): string {
  const blocks = html.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) ?? [];
  return blocks.map((block) => block.replace(/<\/?style\b[^>]*>/gi, "")).join("\n");
}

export function extractBrandWebFonts({
  html,
  baseUrl,
  cssText,
  rendered,
}: {
  html: string;
  baseUrl: string;
  /*
    Stylesheet text already fetched for the page (harvest.ts).
  */
  cssText: string;
  rendered?: RenderedFontEvidence;
}): BrandWebFont[] {
  const css = `${readInlineCss(html)}\n${cssText}`;
  const hosted = findHostedFamilies({ html, baseUrl, css });
  if (hosted.length === 0) {
    return [];
  }
  const cssRoles = readCssRoleFamilies(css);
  const renderedRoles = rendered === undefined ? {} : readRenderedRoleFamilies(rendered);
  const bodyFamily = renderedRoles.body ?? cssRoles.body;
  const roleFamilies: Partial<Record<BrandWebFontRole, string>> = {
    ...(bodyFamily === undefined ? {} : { body: bodyFamily }),
    ...((renderedRoles.heading ?? cssRoles.heading ?? bodyFamily) === undefined
      ? {}
      : { heading: renderedRoles.heading ?? cssRoles.heading ?? bodyFamily }),
  };
  const recorded: BrandWebFont[] = [];
  for (const role of ["heading", "body"] as const) {
    const family = roleFamilies[role];
    if (family === undefined) {
      continue;
    }
    const match = hosted.find((entry) => normalizeFamilyKey(entry.serviceName) === normalizeFamilyKey(family));
    if (match === undefined || !webFontSchema.safeParse({ family, url: match.url }).success) {
      continue;
    }
    const existing = recorded.find((entry) => entry.url === match.url);
    if (existing !== undefined) {
      existing.roles.push(role);
      continue;
    }
    recorded.push({ family, url: match.url, roles: [role] });
  }
  return recorded.slice(0, MAX_RECORDED_WEB_FONTS);
}
