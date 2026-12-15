import { extractImageCandidates, getAttribute } from "@/lib/content-ingestion/extract-page";
import type { ImageCandidate } from "@/lib/content-ingestion/page-scrape";

/*
  When a homepage shows fewer than three distinct kinds of photo, look a
  little further on the same site: the about page (people, places, process)
  and, on a Shopify store, its public product feed. The budget is strict and
  fixed: one robots.txt read plus at most two more requests, each through the
  guarded fetcher with its own byte cap. Anything robots.txt disallows for
  every agent is skipped, and every failure is soft.
*/

export type SupplementalTextFetcher = (args: {
  url: string;
  maxBytes: number;
}) => Promise<string | null>;

export const MAX_SUPPLEMENTAL_REQUESTS = 2;
const MAX_ROBOTS_BYTES = 64 * 1024;
const MAX_SUPPLEMENTAL_PAGE_BYTES = 1024 * 1024;
const MAX_PRODUCT_FEED_BYTES = 400 * 1024;
const MAX_FEED_PRODUCTS = 8;

const ABOUT_PATH_PATTERN = /^\/(?:pages\/)?(?:about(?:-us)?|our-story|story|who-we-are|mission)\/?$/i;

function isShopifyStorefront(html: string): boolean {
  return /cdn\.shopify\.com|\/cdn\/shop\/|Shopify\.theme|shopify-section/i.test(html);
}

/*
  The first same-site link whose path is an about page, as the page wrote it.
*/
export function findAboutPageUrl({ html, finalUrl }: { html: string; finalUrl: string }): string | null {
  const origin = new URL(finalUrl).origin;
  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = getAttribute({ tag: match[0], name: "href" });
    if (href === undefined) {
      continue;
    }
    try {
      const url = new URL(href, finalUrl);
      if (url.origin === origin && ABOUT_PATH_PATTERN.test(url.pathname)) {
        return `${url.origin}${url.pathname}`;
      }
    } catch {
      continue;
    }
  }
  return null;
}

/*
  Disallow rules from the `User-agent: *` groups. Flock has no named agent
  string of its own, so the wildcard group is the one that applies.
*/
export function readWildcardDisallowRules(robotsText: string): string[] {
  const rules: string[] = [];
  let groupAgents: string[] = [];
  let isReadingAgents = false;
  for (const rawLine of robotsText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const separator = line.indexOf(":");
    if (separator < 0) {
      continue;
    }
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (field === "user-agent") {
      groupAgents = isReadingAgents ? [...groupAgents, value] : [value];
      isReadingAgents = true;
      continue;
    }
    isReadingAgents = false;
    if (field === "disallow" && value.length > 0 && groupAgents.includes("*")) {
      rules.push(value);
    }
  }
  return rules;
}

export function isPathAllowed({ path, disallowRules }: { path: string; disallowRules: string[] }): boolean {
  return !disallowRules.some((rule) => {
    const isEndAnchored = rule.endsWith("$");
    const body = (isEndAnchored ? rule.slice(0, -1) : rule)
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*");
    return new RegExp(`^${body}${isEndAnchored ? "$" : ""}`).test(path);
  });
}

interface ShopifyFeedImage {
  src?: unknown;
  width?: unknown;
  height?: unknown;
}

interface ShopifyFeedProduct {
  title?: unknown;
  images?: unknown;
}

/*
  The first image of each product in Shopify's public `/products.json`, which
  carries the true pixel size and a title to use as alt text.
*/
export function readShopifyFeedCandidates(feedText: string): ImageCandidate[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(feedText);
  } catch {
    return [];
  }
  const products = (parsed as { products?: unknown }).products;
  if (!Array.isArray(products)) {
    return [];
  }
  const candidates: ImageCandidate[] = [];
  for (const product of products.slice(0, MAX_FEED_PRODUCTS) as ShopifyFeedProduct[]) {
    const image = Array.isArray(product.images) ? (product.images[0] as ShopifyFeedImage | undefined) : undefined;
    if (image === undefined || typeof image.src !== "string" || !/^https?:\/\//.test(image.src)) {
      continue;
    }
    candidates.push({
      id: `feed_${candidates.length + 1}`,
      sourceUrl: image.src,
      ...(typeof product.title === "string" ? { alt: product.title } : {}),
      ...(typeof image.width === "number" && image.width > 0 ? { width: image.width } : {}),
      ...(typeof image.height === "number" && image.height > 0 ? { height: image.height } : {}),
      documentOrder: 0,
      origin: "structured-data",
      hints: ["product feed"],
    });
  }
  return candidates;
}

/*
  Gather extra candidates from at most two more same-site requests. Each
  returned candidate's documentOrder continues after `startOrder` so the
  homepage keeps priority on ties.
*/
export async function gatherSupplementalCandidates({
  html,
  finalUrl,
  fetchText,
  startOrder,
}: {
  html: string;
  finalUrl: string;
  fetchText: SupplementalTextFetcher;
  startOrder: number;
}): Promise<ImageCandidate[]> {
  const origin = new URL(finalUrl).origin;
  const plannedRequests: Array<{ path: string; kind: "page" | "feed" }> = [];
  const aboutUrl = findAboutPageUrl({ html, finalUrl });
  if (aboutUrl !== null) {
    plannedRequests.push({ path: new URL(aboutUrl).pathname, kind: "page" });
  }
  if (isShopifyStorefront(html)) {
    plannedRequests.push({ path: `/products.json?limit=${MAX_FEED_PRODUCTS}`, kind: "feed" });
  }
  if (plannedRequests.length === 0) {
    return [];
  }
  const robotsText = await fetchText({ url: `${origin}/robots.txt`, maxBytes: MAX_ROBOTS_BYTES }).catch(() => null);
  const disallowRules = robotsText === null ? [] : readWildcardDisallowRules(robotsText);
  const allowedRequests = plannedRequests
    .filter(({ path }) => isPathAllowed({ path, disallowRules }))
    .slice(0, MAX_SUPPLEMENTAL_REQUESTS);
  const results = await Promise.all(
    allowedRequests.map(async ({ path, kind }) => {
      const url = `${origin}${path}`;
      const text = await fetchText({
        url,
        maxBytes: kind === "feed" ? MAX_PRODUCT_FEED_BYTES : MAX_SUPPLEMENTAL_PAGE_BYTES,
      }).catch(() => null);
      if (text === null) {
        return [];
      }
      return kind === "feed"
        ? readShopifyFeedCandidates(text)
        : extractImageCandidates({ html: text, finalUrl: url });
    }),
  );
  return results.flat().map((candidate, index) => ({
    ...candidate,
    documentOrder: startOrder + index + 1,
  }));
}
