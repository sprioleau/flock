import { ROOT_BLOCK_ID, type Block, type EmailDocument, type ImageBlock, type Operation } from "@flock/email-sdk";
import {
  isSampleImageSrc,
  type LibraryImageSource,
  type PreviewImagePool,
} from "../add-blocks/preview-image-fill";

/*
  The user's own images for sections the AGENT builds.

  Section templates never take an image address from the model (a URL field
  would invite it to invent or hotlink one), so every section the agent
  scaffolds or composes arrives with grey placehold.co samples. The gallery
  already swaps those for the user's pictures when a PERSON inserts a section
  (add-blocks/preview-image-fill); the agent path had no equivalent, which is
  how a redesign of an Allbirds launch email ended on a "600 × 600" box while
  the brand's scraped photos and the shoe image generated earlier in the same
  chat sat unused.

  Source order for photo slots:
  1. The draft's own photos (the email being edited or redesigned is the best
     evidence of what it is about, including images generated in this chat).
  2. The canvas brand kit's scraped source images.
  3. The user's uploaded and generated library images, newest first. Scraped
     library rows are skipped: the library spans every brand this person has
     scanned, and another brand's photos in this email would be worse than
     a placeholder.

  Logo slots take the draft's logo, else the kit's CONFIRMED logo (the only
  logo allowed into documents), else the newest library logo.
*/

const LIBRARY_PHOTO_KINDS: ReadonlySet<string> = new Set(["uploaded", "generated"]);

function unique(sources: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const src of sources) {
    if (isSampleImageSrc(src) || !src.startsWith("https://") || seen.has(src)) continue;
    seen.add(src);
    result.push(src);
  }
  return result;
}

export interface AgentImageSources {
  /*
    Newest first, as the library query returns them.
  */
  libraryImages: readonly LibraryImageSource[];
  brandImageUrls: readonly string[];
  brandLogoUrl: string | null;
}

export const EMPTY_AGENT_IMAGE_SOURCES: AgentImageSources = {
  libraryImages: [],
  brandImageUrls: [],
  brandLogoUrl: null,
};

export function buildAgentImagePool({
  draftDoc,
  sources,
  shouldPreferUnusedImages = false,
}: {
  draftDoc: EmailDocument;
  sources: AgentImageSources;
  /*
    True when the new section is ADDED to the draft (scaffoldSection): the
    draft's own photos are already on screen, so fresh ones go first and the
    draft's are the fallback. False for a rebuild, where the draft's photos
    are about to be removed and are the best ones to carry forward.
  */
  shouldPreferUnusedImages?: boolean;
}): PreviewImagePool {
  const draft = collectDraftImagesForAgent(draftDoc);
  const libraryPhotos = sources.libraryImages
    .filter((asset) => LIBRARY_PHOTO_KINDS.has(asset.kind))
    .map((asset) => asset.url);
  const libraryLogos = sources.libraryImages
    .filter((asset) => asset.kind === "logo")
    .map((asset) => asset.url);
  const fresh = [...sources.brandImageUrls, ...libraryPhotos];
  const photos = shouldPreferUnusedImages
    ? unique([...fresh.filter((src) => !draft.photos.includes(src)), ...draft.photos])
    : unique([...draft.photos, ...fresh]);
  const logos = unique([
    ...draft.logos,
    ...(sources.brandLogoUrl === null ? [] : [sources.brandLogoUrl]),
    ...libraryLogos,
  ]);
  return { photos, logo: logos[0] ?? null };
}

function isLogoSlot(image: ImageBlock): boolean {
  return image.properties.role === "logo" || /\blogo$/i.test(image.properties.alt.trim());
}

/*
  The draft's photos (bottom-up, most recently added first) and logos. A
  logo is an image marked role "logo" OR one whose alt text ends in "logo":
  many drafts (the starter email included) carry an unmarked "Flock logo",
  and handing it out as a product photo, or losing it from the header of a
  redesign, are both wrong.
*/
function collectDraftImagesForAgent(doc: EmailDocument): { photos: string[]; logos: string[] } {
  const images: ImageBlock[] = [];
  const visit = (blockId: string): void => {
    const block = doc[blockId];
    if (block === undefined) return;
    if (block.type === "image") {
      images.push(block);
      return;
    }
    for (const childId of (block as { childrenIds?: readonly string[] }).childrenIds ?? []) visit(childId);
  };
  visit(ROOT_BLOCK_ID);
  const bottomUp = images.reverse();
  return {
    photos: bottomUp.filter((image) => !isLogoSlot(image)).map((image) => image.properties.src),
    logos: images
      .slice()
      .reverse()
      .filter((image) => isLogoSlot(image))
      .map((image) => image.properties.src),
  };
}

/*
  The image blocks of one section's subtree in reading order (children
  arrays may list blocks in any order; childrenIds are authoritative).
*/
function collectSectionImages(section: Block, children: readonly Block[]): ImageBlock[] {
  const byId = new Map(children.map((block) => [block.id, block]));
  const images: ImageBlock[] = [];
  const visit = (block: Block): void => {
    if (block.type === "image") {
      images.push(block);
      return;
    }
    for (const childId of (block as { childrenIds?: readonly string[] }).childrenIds ?? []) {
      const child = byId.get(childId);
      if (child !== undefined) visit(child);
    }
  };
  visit(section);
  return images;
}

export interface ImageFillResult {
  ops: Operation[];
  filledImageCount: number;
}

/*
  Swap sample images in every addSection op for the pool's images. Photos are
  handed out in order across the whole batch; once the pool runs out it
  starts over, but never repeats a photo inside one section (a gallery of the
  same picture four times reads as broken; that slot keeps its sample).
  Returns the same op objects when nothing changes.
*/
export function fillOperationImages({
  ops,
  pool,
}: {
  ops: readonly Operation[];
  pool: PreviewImagePool;
}): ImageFillResult {
  let nextPhotoIndex = 0;
  let filledImageCount = 0;
  const filledOps = ops.map((op): Operation => {
    if (op.name !== "addSection" || op.children === undefined) return op;
    const replacements = new Map<string, string>();
    const usedInSection = new Set<string>();
    for (const image of collectSectionImages(op.section, op.children)) {
      if (!isSampleImageSrc(image.properties.src)) continue;
      let src: string | null = null;
      if (isLogoSlot(image)) {
        src = pool.logo;
      } else if (pool.photos.length > 0) {
        for (let attempt = 0; attempt < pool.photos.length; attempt += 1) {
          const candidate = pool.photos[nextPhotoIndex % pool.photos.length]!;
          nextPhotoIndex += 1;
          if (!usedInSection.has(candidate)) {
            src = candidate;
            break;
          }
        }
      }
      if (src === null) continue;
      usedInSection.add(src);
      replacements.set(image.id, src);
    }
    if (replacements.size === 0) return op;
    filledImageCount += replacements.size;
    return {
      ...op,
      children: op.children.map((block) => {
        const src = replacements.get(block.id);
        return src === undefined || block.type !== "image"
          ? block
          : { ...block, properties: { ...block.properties, src } };
      }),
    };
  });
  return { ops: filledOps, filledImageCount };
}

/*
  The updateBlockProperties ops that fill an ALREADY APPLIED section (the
  scaffoldSection path resolves its addSection inside dispatch, so the fill
  is a follow-up in the same batch).
*/
export function buildSectionImageFillOps({
  appliedOp,
  pool,
}: {
  appliedOp: Operation;
  pool: PreviewImagePool;
}): Operation[] {
  if (appliedOp.name !== "addSection") return [];
  const { ops } = fillOperationImages({ ops: [appliedOp], pool });
  const filled = ops[0];
  if (filled === undefined || filled === appliedOp || filled.name !== "addSection") return [];
  const before = new Map((appliedOp.children ?? []).map((block) => [block.id, block]));
  return (filled.children ?? []).flatMap((block): Operation[] => {
    const previous = before.get(block.id);
    if (block.type !== "image" || previous === undefined || previous.type !== "image") return [];
    if (previous.properties.src === block.properties.src) return [];
    return [{ name: "updateBlockProperties", blockId: block.id, properties: { src: block.properties.src } }];
  });
}
