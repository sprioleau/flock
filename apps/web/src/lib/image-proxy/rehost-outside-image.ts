import { ConvexHttpClient } from "convex/browser";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { fetchBinaryResource } from "../brand-kit-extraction/fetch-page";
import { validateUrlSyntax } from "../brand-kit-extraction/url-guard";

/*
  Copies an outside image (a brand's CDN, a scraped page) into this
  deployment's Convex storage so the /i/ proxy may crop it. The proxy only
  fetches Flock's own storage, so this is the one place an arbitrary host is
  read, and it carries the full SSRF rails:

  - https only, no credentials in the URL, private IP literals and internal
    hostnames refused before any request;
  - every hop (redirects included) re-checked after DNS resolution, so a
    public name cannot point or bounce us into a private range
    (fetchBinaryResource);
  - a hard size cap, a deadline, and a raster-image content-type allowlist
    (no SVG: the proxy would have to rasterize untrusted markup).

  The copy is a plain storage file, not a library asset: delivery has no
  session to file it under, and it must outlive any draft cleanup because
  sent emails point at it.

  FAIL-SOFT: any failure returns null and is logged; the caller keeps the
  original src. A send never breaks over an image.

  Copies are cached per server instance by source URL (failures are not),
  so exporting or test-sending the same email again does not copy again.
*/

export const MAX_REHOST_BYTES = 10 * 1024 * 1024;
const REHOST_TIMEOUT_MS = 8_000;
const MAX_CACHED_COPIES = 500;

const REHOSTABLE_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);

export type FetchOutsideImage = (url: string) => Promise<{ bytes: Uint8Array; contentType: string } | null>;

export type StoreRehostedImage = (args: { bytes: Uint8Array; contentType: string }) => Promise<string | null>;

/*
  Whether a URL may be fetched at all: https, no userinfo, and not a
  private, loopback or internal host by its spelling. DNS-level checks
  happen per hop in the fetch itself.
*/
export function getIsRehostableSourceUrl(sourceUrl: string): boolean {
  const syntax = validateUrlSyntax(sourceUrl);
  if (!syntax.isAllowed) {
    return false;
  }
  const { url } = syntax;
  return url.protocol === "https:" && url.username === "" && url.password === "";
}

async function fetchOutsideImageGuarded(url: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const fetched = await fetchBinaryResource({ url, maxBytes: MAX_REHOST_BYTES, timeoutMs: REHOST_TIMEOUT_MS });
  if (!fetched.isOk) {
    console.warn(JSON.stringify({ tag: "flock.rehostImage.fetchFailed", url, reason: fetched.reason }));
    return null;
  }
  return { bytes: fetched.bytes, contentType: fetched.contentType };
}

function createConvexStore(convexUrl: string | undefined): StoreRehostedImage {
  return async ({ bytes, contentType }) => {
    if (convexUrl === undefined || convexUrl.length === 0) {
      return null;
    }
    const convex = new ConvexHttpClient(convexUrl);
    const postUrl = await convex.mutation(api.files.generateUploadUrl, {});
    const uploadResponse = await fetch(postUrl, {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: new Blob([bytes.buffer as ArrayBuffer], { type: contentType }),
      signal: AbortSignal.timeout(REHOST_TIMEOUT_MS),
    });
    if (!uploadResponse.ok) {
      throw new Error(`Storage upload failed with status ${uploadResponse.status}`);
    }
    const { storageId } = (await uploadResponse.json()) as { storageId: Id<"_storage"> };
    return await convex.query(api.files.getFileUrl, { storageId });
  };
}

const rehostedCopies = new Map<string, Promise<string | null>>();

/*
  Test seam: forget every cached copy.
*/
export function clearRehostCache() {
  rehostedCopies.clear();
}

async function copyIntoStorage({
  sourceUrl,
  fetchImage,
  storeImage,
}: {
  sourceUrl: string;
  fetchImage: FetchOutsideImage;
  storeImage: StoreRehostedImage;
}): Promise<string | null> {
  try {
    const fetched = await fetchImage(sourceUrl);
    if (fetched === null) {
      return null;
    }
    if (!REHOSTABLE_CONTENT_TYPES.has(fetched.contentType) || fetched.bytes.byteLength > MAX_REHOST_BYTES) {
      console.warn(
        JSON.stringify({ tag: "flock.rehostImage.notStorable", url: sourceUrl, contentType: fetched.contentType }),
      );
      return null;
    }
    return await storeImage(fetched);
  } catch (error) {
    console.warn(
      JSON.stringify({
        tag: "flock.rehostImage.failed",
        url: sourceUrl,
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    return null;
  }
}

/*
  The stored copy's URL, or null when the image may not or could not be
  copied. Never throws.
*/
export async function rehostOutsideImage({
  sourceUrl,
  convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL,
  fetchImage = fetchOutsideImageGuarded,
  storeImage = createConvexStore(convexUrl),
}: {
  sourceUrl: string;
  convexUrl?: string;
  fetchImage?: FetchOutsideImage;
  storeImage?: StoreRehostedImage;
}): Promise<string | null> {
  if (!getIsRehostableSourceUrl(sourceUrl)) {
    console.warn(JSON.stringify({ tag: "flock.rehostImage.refusedUrl", url: sourceUrl }));
    return null;
  }
  const cached = rehostedCopies.get(sourceUrl);
  if (cached !== undefined) {
    return cached;
  }
  const pending = copyIntoStorage({ sourceUrl, fetchImage, storeImage });
  rehostedCopies.set(sourceUrl, pending);
  if (rehostedCopies.size > MAX_CACHED_COPIES) {
    const oldestKey = rehostedCopies.keys().next().value;
    if (oldestKey !== undefined) {
      rehostedCopies.delete(oldestKey);
    }
  }
  const storedUrl = await pending;
  if (storedUrl === null) {
    rehostedCopies.delete(sourceUrl);
  }
  return storedUrl;
}
