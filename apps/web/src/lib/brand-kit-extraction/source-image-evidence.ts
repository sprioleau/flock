import {
  MAX_BRAND_SOURCE_IMAGES,
  type BrandSourceImage,
} from "@/lib/brand-kit";
import {
  extractImageCandidates,
  getAttribute,
  toAbsoluteHttpUrl,
} from "@/lib/content-ingestion/extract-page";
import type { ImageCandidate } from "@/lib/content-ingestion/page-scrape";
import { isImageUrlRenderable } from "./verify-image-url";
import {
  countStrongFamilies,
  dedupeRenditions,
  isNonPhotoCandidate,
  orderForVariety,
  toEmailSizedCandidate,
} from "./image-candidate-ranking";
import {
  gatherSupplementalCandidates,
  type SupplementalTextFetcher,
} from "./supplemental-image-pages";

/*
  Below this many distinct strong photo families on the homepage, a couple of
  same-site pages are read for more (see supplemental-image-pages.ts).
*/
const MIN_STRONG_FAMILIES_BEFORE_CRAWL = 3;

const MAX_IMAGE_CANDIDATES_TO_VERIFY = 8;

export type ImageUrlVerifier = (url: string) => Promise<boolean>;

async function verifyImageUrlByDefault(url: string): Promise<boolean> {
  return isImageUrlRenderable({ url });
}

function isDecorativeCandidate(candidate: ImageCandidate): boolean {
  const labels = [candidate.alt, candidate.nearestHeading, candidate.sourceUrl, ...candidate.hints]
    .filter((value): value is string => value !== undefined)
    .join(" ")
    .toLowerCase();
  const isLogoOrIcon = /(?:^|[\s/_-])(favicon|icon|logo|sprite)(?:[\s/_.-]|$)/i.test(labels);
  /*
    A file or query-wrapped path like "PBSKidsLogo.png" has no delimiter
    around "logo", so the whole decoded URL path is also checked for it.
  */
  const hasLogoInPath = /logo/i.test(
    (() => {
      try {
        const url = new URL(candidate.sourceUrl);
        return decodeURIComponent(`${url.pathname} ${url.searchParams.get("url") ?? ""}`);
      } catch {
        return candidate.sourceUrl;
      }
    })(),
  );
  const isSmall =
    candidate.width !== undefined &&
    candidate.height !== undefined &&
    (candidate.width < 100 || candidate.height < 100);
  return isLogoOrIcon || hasLogoInPath || isSmall;
}

function isThirdPartyMarkCandidate(candidate: ImageCandidate): boolean {
  const context = [
    candidate.nearestHeading,
    candidate.surroundingText,
    candidate.sourceUrl,
    ...candidate.hints,
  ]
    .filter((value): value is string => value !== undefined)
    .join(" ")
    .toLowerCase();
  const isIntegrationContext =
    /\b(integrations?|services?|connect(?:s|ed)?|works with|partners?|customers?|trusted by|used by|compatible)\b/i.test(
      context,
    );
  if (!isIntegrationContext) {
    return false;
  }
  const pathname = (() => {
    try {
      return new URL(candidate.sourceUrl).pathname.toLowerCase();
    } catch {
      return candidate.sourceUrl.toLowerCase();
    }
  })();
  const isVector = pathname.endsWith(".svg");
  const isCompact =
    candidate.width === undefined ||
    candidate.height === undefined ||
    Math.max(candidate.width, candidate.height) <= 160;
  const alt = candidate.alt?.trim() ?? "";
  const isShortLabel = alt.length > 0 && alt.length <= 48 && alt.split(/\s+/).length <= 5;
  const hasNoDescription = alt.length === 0;
  return isCompact && (isVector || isShortLabel || hasNoDescription);
}

function getCandidateScore(candidate: ImageCandidate): number {
  let score = 0;
  if (candidate.origin === "inline" || candidate.origin === "css-background") {
    score += 40;
  } else if (candidate.origin === "structured-data") {
    score += 24;
  } else if (candidate.origin === "og-image") {
    score += 16;
  }
  if (candidate.width !== undefined && candidate.height !== undefined) {
    const shortestEdge = Math.min(candidate.width, candidate.height);
    score += shortestEdge >= 400 ? 24 : shortestEdge >= 200 ? 12 : 0;
    /*
      A thumbnail under 300px looks soft at email width; prefer anything
      larger when there is a choice.
    */
    if (shortestEdge < 300) {
      score -= 8;
    }
    /*
      A large original leaves room to crop for a hero; between two otherwise
      equal pictures, the bigger one leads its family.
    */
    if (shortestEdge >= 800) {
      score += 6;
    }
  }
  if ((candidate.alt?.trim().length ?? 0) > 0) {
    score += 10;
  }
  if ((candidate.nearestHeading?.trim().length ?? 0) > 0) {
    score += 8;
  }
  if ((candidate.surroundingText?.trim().length ?? 0) > 0) {
    score += 4;
  }
  return score;
}

function toBrandSourceImage(candidate: ImageCandidate): BrandSourceImage {
  return {
    url: candidate.sourceUrl,
    ...(candidate.alt === undefined ? {} : { alt: candidate.alt }),
    ...(candidate.width === undefined ? {} : { width: candidate.width }),
    ...(candidate.height === undefined ? {} : { height: candidate.height }),
  };
}

/*
  Select a small, verifiably renderable visual sample from the same generic
  page-image harvest used by content ingestion. Selection is deterministic:
  content images with useful dimensions/context beat metadata fallbacks, while
  logos, icons, and tiny chrome are removed, and one picture from each visual
  family leads before a grid gets a second slot. A site that exposes fewer
  than four honest candidates returns fewer rather than padding with
  inventions.
*/
export async function selectRepresentativeSourceImages({
  html,
  finalUrl,
  verifyImageUrl = verifyImageUrlByDefault,
  fetchSupplementalText = null,
}: {
  html: string;
  finalUrl: string;
  verifyImageUrl?: ImageUrlVerifier;
  /*
    Guarded text fetcher for the small same-site crawl. Null (the default)
    reads only the page that was passed in.
  */
  fetchSupplementalText?: SupplementalTextFetcher | null;
}): Promise<BrandSourceImage[]> {
  /*
    Candidates are read straight from the markup. Going through the page's
    prose extractor would refuse a client-rendered storefront for thin text
    and would cap the list at 12 header and menu images in document order.
  */
  const pageCandidates = prepareCandidates(extractImageCandidates({ html, finalUrl }));
  const candidates =
    fetchSupplementalText === null || countStrongFamilies(pageCandidates) >= MIN_STRONG_FAMILIES_BEFORE_CRAWL
      ? pageCandidates
      : prepareCandidates([
          ...pageCandidates,
          ...(await gatherSupplementalCandidates({
            html,
            finalUrl,
            fetchText: fetchSupplementalText,
            startOrder: pageCandidates.reduce(
              (latest, candidate) => Math.max(latest, candidate.documentOrder),
              0,
            ),
          })),
        ]);
  const bodyImages = await selectBodyImages({ candidates, verifyImageUrl });
  if (bodyImages.length > 0) {
    return bodyImages;
  }
  return selectShareImageFallback({ html, finalUrl, verifyImageUrl });
}

/*
  Drop chrome, collapse renditions of one picture, and ask for email-sized
  files, in that order: dedupe compares the original sizes.
*/
function prepareCandidates(candidates: ImageCandidate[]): ImageCandidate[] {
  return dedupeRenditions(
    candidates.filter(
      (candidate) =>
        !isDecorativeCandidate(candidate) &&
        !isThirdPartyMarkCandidate(candidate) &&
        !isNonPhotoCandidate(candidate),
    ),
  ).map(toEmailSizedCandidate);
}

async function selectBodyImages({
  candidates,
  verifyImageUrl,
}: {
  candidates: ImageCandidate[];
  verifyImageUrl: ImageUrlVerifier;
}): Promise<BrandSourceImage[]> {
  const scoredCandidates = [...candidates].sort((left, right) => {
    const scoreDifference = getCandidateScore(right) - getCandidateScore(left);
    return scoreDifference === 0 ? left.documentOrder - right.documentOrder : scoreDifference;
  });
  const rankedCandidates = orderForVariety(scoredCandidates).slice(0, MAX_IMAGE_CANDIDATES_TO_VERIFY);
  const verification = await Promise.all(
    rankedCandidates.map(async (candidate) => ({
      candidate,
      isRenderable: await verifyImageUrl(candidate.sourceUrl),
    })),
  );
  return verification
    .filter(({ isRenderable }) => isRenderable)
    .slice(0, MAX_BRAND_SOURCE_IMAGES)
    .map(({ candidate }) => toBrandSourceImage(candidate));
}

/*
  The page's own share image (og:image, then twitter:image), for pages whose
  body gave nothing: client-rendered sites whose HTML has no readable content
  (the page extractor then refuses it outright) or whose images are all chrome.
  It passes the same logo/icon exclusion and render check as any other image.
*/
async function selectShareImageFallback({
  html,
  finalUrl,
  verifyImageUrl,
}: {
  html: string;
  finalUrl: string;
  verifyImageUrl: ImageUrlVerifier;
}): Promise<BrandSourceImage[]> {
  const metaValues = new Map<string, string>();
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const key = (
      getAttribute({ tag, name: "property" }) ??
      getAttribute({ tag, name: "name" }) ??
      ""
    ).toLowerCase();
    const content = getAttribute({ tag, name: "content" });
    if (content !== undefined && content.length > 0 && !metaValues.has(key)) {
      metaValues.set(key, content);
    }
  }
  for (const key of ["og:image", "og:image:url", "twitter:image"]) {
    const url = toAbsoluteHttpUrl({ candidate: metaValues.get(key), baseUrl: finalUrl });
    if (url === undefined) {
      continue;
    }
    const candidate: ImageCandidate = {
      id: "share-image",
      sourceUrl: url,
      origin: "og-image",
      documentOrder: 0,
      hints: [],
    };
    if (isDecorativeCandidate(candidate) || isThirdPartyMarkCandidate(candidate)) {
      continue;
    }
    if (await verifyImageUrl(url)) {
      return [toBrandSourceImage(candidate)];
    }
  }
  return [];
}
