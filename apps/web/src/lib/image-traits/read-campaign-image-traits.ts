import type { EmailDocument } from "@flock/email-sdk";
import { mapWithConcurrency } from "@/lib/brand-kit-extraction/map-with-concurrency";
import { guardUrl, type UrlGuardResult } from "@/lib/brand-kit-extraction/url-guard";
import { measureImageTraits, type ImageTraits } from "./measure-image-traits";

/*
  The images of imported campaigns, read from wherever the brand's emails
  host them and measured. Every address and every redirect passes the same
  SSRF guard the site scrape uses, so a campaign cannot point the server at
  an internal address. A file that cannot be fetched or decoded is skipped.
*/

export const MAX_CAMPAIGN_IMAGES = 24;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const CONCURRENCY = 4;
/*
  Icons, social badges and logos: smaller than this on the long side, an
  image says nothing about how the brand builds its pictures.
*/
const MIN_IMAGE_SIDE = 150;

export interface CampaignImageSource {
  documentId: string;
  url: string;
}

export interface MeasuredCampaignImage extends ImageTraits {
  documentId: string;
  url: string;
}

export type UrlGuard = (rawUrl: string) => Promise<UrlGuardResult>;

function isMeasurableAddress(src: unknown): src is string {
  return typeof src === "string" && src.startsWith("https://") && !src.includes("placehold.co");
}

function imageAddresses(doc: EmailDocument): string[] {
  return Object.values(doc).flatMap((block) => {
    if (block.type !== "image") {
      return [];
    }
    const src = (block.properties as { src?: unknown }).src;
    return isMeasurableAddress(src) ? [src] : [];
  });
}

/*
  One image from each campaign in turn, so a long campaign does not crowd
  out the rest under the cap. The same file in two campaigns is read once.
*/
export function collectCampaignImageSources({
  drafts,
  maxImages = MAX_CAMPAIGN_IMAGES,
}: {
  drafts: ReadonlyArray<{ documentId: string; doc: EmailDocument }>;
  maxImages?: number;
}): CampaignImageSource[] {
  const queues = drafts.map((draft) => ({ documentId: draft.documentId, urls: imageAddresses(draft.doc) }));
  const seen = new Set<string>();
  const sources: CampaignImageSource[] = [];
  let hasMore = true;
  while (hasMore && sources.length < maxImages) {
    hasMore = false;
    for (const queue of queues) {
      while (queue.urls.length > 0) {
        const url = queue.urls.shift()!;
        if (seen.has(url)) {
          continue;
        }
        seen.add(url);
        sources.push({ documentId: queue.documentId, url });
        break;
      }
      hasMore ||= queue.urls.length > 0;
      if (sources.length >= maxImages) {
        break;
      }
    }
  }
  return sources;
}

export async function fetchGuardedImageBytes({
  url,
  fetchImpl = fetch,
  guard = guardUrl,
  isAcceptedType = (contentType: string) => contentType.startsWith("image/"),
  headers,
}: {
  url: string;
  fetchImpl?: typeof fetch;
  guard?: UrlGuard;
  /*
    Which content types to read; images by default. A font or a stylesheet
    is read through the same guard by passing its own test.
  */
  isAcceptedType?: (contentType: string) => boolean;
  headers?: Record<string, string>;
}): Promise<Buffer | null> {
  try {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const verdict = await guard(current);
      if (!verdict.isAllowed) {
        return null;
      }
      const response = await fetchImpl(verdict.url.toString(), {
        redirect: "manual",
        ...(headers === undefined ? {} : { headers }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (location === null) {
          return null;
        }
        current = new URL(location, verdict.url).toString();
        continue;
      }
      if (!response.ok) {
        return null;
      }
      const contentType = response.headers.get("content-type");
      if (contentType !== null && !isAcceptedType(contentType.toLowerCase())) {
        return null;
      }
      if (Number(response.headers.get("content-length") ?? "0") > MAX_IMAGE_BYTES) {
        return null;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      return bytes.byteLength > MAX_IMAGE_BYTES ? null : bytes;
    }
    return null;
  } catch {
    return null;
  }
}

export async function readCampaignImageTraits({
  sources,
  fetchImpl = fetch,
  guard = guardUrl,
}: {
  sources: readonly CampaignImageSource[];
  fetchImpl?: typeof fetch;
  guard?: UrlGuard;
}): Promise<MeasuredCampaignImage[]> {
  const measured = await mapWithConcurrency({
    items: sources,
    concurrency: CONCURRENCY,
    mapItem: async (source): Promise<MeasuredCampaignImage | null> => {
      const bytes = await fetchGuardedImageBytes({ url: source.url, fetchImpl, guard });
      if (bytes === null) {
        return null;
      }
      const traits = await measureImageTraits(bytes);
      if (traits === null || Math.max(traits.width, traits.height) < MIN_IMAGE_SIDE) {
        return null;
      }
      return { documentId: source.documentId, url: source.url, ...traits };
    },
  });
  return measured.filter((image) => image !== null);
}
