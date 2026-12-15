import type { EmailDocument } from "@flock/email-sdk";

/*
  Asset handles for level 2 markup.

  URLs share long prefixes: every image of a draft sits in one folder, every
  link points into one site. Each such prefix that two or more URLs share is
  declared once in the view's asset table, and the URLs under it are written
  as the handle plus the rest of the path:

    @asset img:starbucks https://flockto.email/demo-brands/starbucks
    <image id=i204 src=img:starbucks/logo.svg … />
    @asset url:starbucks https://www.starbucks.com
    <button id=b545 href=url:starbucks/new …>

  `img:` prefixes images (src and background images), `url:` links. The
  name comes from the prefix itself (its last folder, or the site name for
  a bare origin), so the same prefix gets the same handle on every request.
  The edit compiler expands `<handle>` and `<handle>/<rest>` back to the full
  URL anywhere an attribute value is written; a full URL is always accepted
  as well. A URL that shares no prefix with another stays inline.
*/

const IMAGE_URL_PROPERTIES: ReadonlySet<string> = new Set(["src", "backgroundImageUrl"]);
const URL_PROPERTIES: ReadonlySet<string> = new Set(["src", "backgroundImageUrl", "href"]);
const MIN_URLS_PER_PREFIX = 2;
const MAX_NAME_LENGTH = 16;
const HTTP_URL = /^https?:\/\/[^\s/]+/;

/*
  A handle, optionally followed by a path: img:starbucks or img:starbucks/logo.svg.
*/
export const HANDLE_REFERENCE_PATTERN = /^((?:img|url):[a-z0-9][a-z0-9-]*)(\/\S*)?$/;

export interface AssetTable {
  /*
    Handle → the URL prefix it stands for (no trailing slash).
  */
  prefixByHandle: ReadonlyMap<string, string>;
}

type AssetKind = "img" | "url";

function collectLinkHrefs(value: unknown, onHref: (href: string) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) collectLinkHrefs(item, onHref);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  const record = value as Record<string, unknown>;
  if (record.type === "link" && typeof (record.attrs as { href?: unknown } | undefined)?.href === "string") {
    onHref((record.attrs as { href: string }).href);
  }
  for (const child of Object.values(record)) collectLinkHrefs(child, onHref);
}

/*
  Every URL the document holds, by kind, in document-map order.
*/
function collectUrls(doc: EmailDocument): Map<AssetKind, string[]> {
  const urls = new Map<AssetKind, string[]>([
    ["img", []],
    ["url", []],
  ]);
  const add = ({ kind, url }: { kind: AssetKind; url: string }) => {
    if (HTTP_URL.test(url) && !/\s/.test(url)) urls.get(kind)!.push(url);
  };
  for (const block of Object.values(doc)) {
    const properties = block.properties as Record<string, unknown>;
    for (const name of URL_PROPERTIES) {
      const value = properties[name];
      if (typeof value === "string") add({ kind: IMAGE_URL_PROPERTIES.has(name) ? "img" : "url", url: value });
    }
    if (block.type === "text") collectLinkHrefs(properties.text, (href) => add({ kind: "url", url: href }));
  }
  return urls;
}

function getOrigin(url: string): string {
  return HTTP_URL.exec(url)?.[0] ?? url;
}

/*
  The longest prefix every URL shares that ends at a path boundary (never
  shorter than the origin).
*/
function getSharedPrefix(urls: readonly string[]): string {
  const origin = getOrigin(urls[0]!);
  let prefix = urls[0]!;
  for (const url of urls.slice(1)) {
    let length = 0;
    while (length < prefix.length && length < url.length && prefix[length] === url[length]) length += 1;
    prefix = prefix.slice(0, length);
  }
  const isBoundary = (text: string) => urls.every((url) => url.length === text.length || url[text.length] === "/");
  while (prefix.length > origin.length && !isBoundary(prefix)) {
    prefix = prefix.slice(0, prefix.lastIndexOf("/"));
  }
  return prefix.length < origin.length || !isBoundary(prefix) ? origin : prefix;
}

function nameFromPrefix(prefix: string): string {
  const origin = getOrigin(prefix);
  const path = prefix.slice(origin.length);
  const lastFolder = path.split("/").filter((segment) => segment !== "").at(-1);
  const host = origin.replace(/^https?:\/\//, "").replace(/^www\./, "");
  const raw = lastFolder ?? host.split(".")[0] ?? "site";
  const name = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_NAME_LENGTH)
    .replace(/-+$/, "");
  return name === "" ? "site" : name;
}

export function buildAssetTable(doc: EmailDocument): AssetTable {
  const prefixByHandle = new Map<string, string>();
  for (const [kind, urls] of collectUrls(doc)) {
    const byOrigin = new Map<string, string[]>();
    for (const url of urls) byOrigin.set(getOrigin(url), [...(byOrigin.get(getOrigin(url)) ?? []), url]);
    for (const originUrls of byOrigin.values()) {
      if (originUrls.length < MIN_URLS_PER_PREFIX) continue;
      const prefix = getSharedPrefix(originUrls);
      const base = `${kind}:${nameFromPrefix(prefix)}`;
      let handle = base;
      for (let suffix = 2; prefixByHandle.has(handle); suffix += 1) handle = `${base}${suffix}`;
      prefixByHandle.set(handle, prefix);
    }
  }
  return { prefixByHandle };
}

/*
  The handle spelling of a URL, or the URL itself when no prefix covers it.
*/
export function toAssetReference({
  url,
  assets,
  kind,
}: {
  url: string;
  assets: AssetTable;
  kind: AssetKind;
}): string {
  let best: [string, string] | null = null;
  for (const [handle, prefix] of assets.prefixByHandle) {
    if (!handle.startsWith(`${kind}:`)) continue;
    const isCovered = url === prefix || url.startsWith(`${prefix}/`);
    if (isCovered && (best === null || prefix.length > best[1].length)) best = [handle, prefix];
  }
  return best === null ? url : `${best[0]}${url.slice(best[1].length)}`;
}

/*
  The URL a handle reference stands for, or null when it is not one.
*/
export function resolveAssetReference({ value, assets }: { value: string; assets: AssetTable }): string | null {
  const match = HANDLE_REFERENCE_PATTERN.exec(value.trim());
  if (match === null) return null;
  const prefix = assets.prefixByHandle.get(match[1]!);
  return prefix === undefined ? null : `${prefix}${match[2] ?? ""}`;
}

export function getAssetKind(propertyName: string): AssetKind {
  return IMAGE_URL_PROPERTIES.has(propertyName) ? "img" : "url";
}
