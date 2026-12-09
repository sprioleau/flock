import { ROOT_BLOCK_ID, type BlockId, type EmailDocument, type ImageBlock } from "@flock/email-sdk";

/*
  Real images for section-gallery previews, with NO inference: the gallery's
  thumbnails and the canvas hover ghost swap a template's grey sample images
  for pictures the user already has, chosen by a fixed rule so a thumbnail
  never flickers between renders.

  Source order for photo slots:
  1. Images already in the current draft, most recent first. Blocks carry no
     creation time, so "recent" is document order read from the bottom up:
     the image nearest the end of the email was, in practice, added last.
  2. The user's asset library, newest first (the order the library query
     already returns), skipping logos and social cards, which are not photos.
  3. Nothing left → the slot keeps the template's own sample image.

  Logo slots (an image marked role "logo", or any image in a header template)
  take the draft's own logo, else the brand kit's confirmed logo, else the
  newest library logo — never a photo, which would put a product shot where a
  wordmark belongs.

  Each photo is used at most once per preview: a gallery of four showing the
  same picture four times reads as broken, so a short pool leaves the
  remaining slots on their samples instead.
*/

export interface PreviewImagePool {
  photos: readonly string[];
  logo: string | null;
}

export const EMPTY_PREVIEW_IMAGE_POOL: PreviewImagePool = { photos: [], logo: null };

/*
  The fields of a library asset this module reads.
*/
export interface LibraryImageSource {
  url: string;
  kind: string;
}

const NON_PHOTO_LIBRARY_KINDS: ReadonlySet<string> = new Set(["logo", "social-card"]);

/*
  Catalog samples and demo stand-ins are not the user's images.
*/
export function isSampleImageSrc(src: string): boolean {
  return src.trim().length === 0 || /^https?:\/\/placehold\.co\//i.test(src);
}

function collectImagesInReadingOrder(doc: EmailDocument): ImageBlock[] {
  const images: ImageBlock[] = [];
  function visit(blockId: BlockId): void {
    const block = doc[blockId];
    if (block === undefined) {
      return;
    }
    if (block.type === "image") {
      images.push(block);
      return;
    }
    for (const childId of block.childrenIds as readonly BlockId[]) {
      visit(childId);
    }
  }
  visit(ROOT_BLOCK_ID);
  return images;
}

function uniqueRealSources(sources: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const src of sources) {
    if (isSampleImageSrc(src) || seen.has(src)) {
      continue;
    }
    seen.add(src);
    unique.push(src);
  }
  return unique;
}

/*
  The draft's photos (bottom-up) and logos, sample images excluded.
*/
export function collectDraftImages(doc: EmailDocument): { photos: string[]; logos: string[] } {
  const bottomUp = collectImagesInReadingOrder(doc).reverse();
  return {
    photos: uniqueRealSources(
      bottomUp.filter((image) => image.properties.role !== "logo").map((image) => image.properties.src),
    ),
    logos: uniqueRealSources(
      bottomUp.filter((image) => image.properties.role === "logo").map((image) => image.properties.src),
    ),
  };
}

export function buildPreviewImagePool(args: {
  draftDoc: EmailDocument;
  /*
    Newest first, as the library query returns them.
  */
  libraryImages: readonly LibraryImageSource[];
  brandLogoUrl: string | null;
}): PreviewImagePool {
  const draft = collectDraftImages(args.draftDoc);
  const libraryPhotos = args.libraryImages
    .filter((asset) => !NON_PHOTO_LIBRARY_KINDS.has(asset.kind))
    .map((asset) => asset.url);
  const libraryLogos = args.libraryImages
    .filter((asset) => asset.kind === "logo")
    .map((asset) => asset.url);
  const logos = uniqueRealSources([
    ...draft.logos,
    ...(args.brandLogoUrl === null ? [] : [args.brandLogoUrl]),
    ...libraryLogos,
  ]);
  return {
    photos: uniqueRealSources([...draft.photos, ...libraryPhotos]),
    logo: logos[0] ?? null,
  };
}

/*
  A stable identity for a pool's contents, for memo keys.
*/
export function getPreviewImagePoolKey(pool: PreviewImagePool): string {
  return JSON.stringify({ logo: pool.logo, photos: pool.photos });
}

export function parsePreviewImagePoolKey(key: string): PreviewImagePool {
  return JSON.parse(key) as PreviewImagePool;
}

/*
  `doc` with its image sources swapped for the pool's, in reading order.
  Returns the same reference when nothing changes.
*/
export function fillPreviewImages(args: {
  doc: EmailDocument;
  pool: PreviewImagePool;
  /*
    Every image in a header template is its logo slot.
  */
  isHeaderTemplate: boolean;
}): EmailDocument {
  const { doc, pool, isHeaderTemplate } = args;
  let nextPhotoIndex = 0;
  let filled: EmailDocument | null = null;
  for (const image of collectImagesInReadingOrder(doc)) {
    const isLogoSlot = isHeaderTemplate || image.properties.role === "logo";
    let src: string | null = null;
    if (isLogoSlot) {
      src = pool.logo;
    } else if (nextPhotoIndex < pool.photos.length) {
      src = pool.photos[nextPhotoIndex] ?? null;
      nextPhotoIndex += 1;
    }
    if (src === null || src === image.properties.src) {
      continue;
    }
    filled ??= { ...doc };
    filled[image.id] = { ...image, properties: { ...image.properties, src } };
  }
  return filled ?? doc;
}
