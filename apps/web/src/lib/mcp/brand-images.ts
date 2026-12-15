import { createEmptyDocument, type Block, type ImageBlock, type Operation } from "@flock/email-sdk";
import type { BrandKit } from "@/lib/brand-kit";
import { isLogoSlot } from "@/lib/brand-logo-blocks";
import {
  buildAgentImagePool,
  fillOperationImages,
  type AgentImagePool,
} from "@/components/studio/chat/agent-image-fill";
import { isSampleImageSrc, type LibraryImageSource } from "@/components/studio/add-blocks/preview-image-fill";
import { resolveBrandLogoUrl, settleLogoSlots } from "./brand-logo";

/*
  The images on drafts the MCP composer builds: the logo AND every photo slot,
  filled in one pass the way the in-app agent does it.

  WHY THIS EXISTS. The in-app agent (create-agent-drafts) hands the composed
  ops to `fillOperationImages` with a pool built by `buildAgentImagePool`.
  `create_email_drafts` composes with the same `buildComposedDrafts` but
  passed an empty photo pool, so every hero, product and feature slot kept the
  template's grey "600 x 600" sample. A benchmark of 33 MCP drafts found 18
  with no real image for exactly that reason.

  The pool, in order:
  1. Photos the template params already carry (`imageSrc` the caller set, for
     example from read_web_page) stay where the caller put them and are never
     replaced; they also rejoin the pool LAST, so a second slot reaches for a
     fresh picture before it repeats one that is already on screen.
  2. The brand kit's scraped source images, with their stored sizes, so a wide
     screenshot is not cropped into a fill-row slot.
  3. The caller's uploaded and generated library images, newest first.
  Scraped library rows are skipped (they span every brand the person scanned).
  The logo is the kit's logo only, never another brand's.

  WHAT HAPPENS WHEN THE POOL RUNS OUT. The in-app path leaves the sample in
  place (the person sees it in the editor and fills it). A sent email must not
  carry a grey "600 x 600" box, so on the MCP path a slot that is still a
  sample is REMOVED, and the section collapses around it:
  - the image's column goes, the remaining columns share the row's width (a
    text-and-image hero becomes a full-width text hero);
  - an image inside a column that has other content (a product card's photo)
    goes alone, leaving the name, price and button;
  - a section left with nothing at all (a gallery or mosaic that was only
    images) is dropped, and later sections' insert positions shift up.
*/

export interface BrandImageSources {
  brandKit: BrandKit | null;
  /*
    The caller's studio library rows (url and kind).
  */
  libraryImages?: readonly LibraryImageSource[];
}

function collectCallerPhotos(ops: readonly Operation[]): string[] {
  const photos: string[] = [];
  for (const op of ops) {
    if (op.name !== "addSection" || op.children === undefined) {
      continue;
    }
    for (const block of op.children) {
      if (block.type === "image" && !isLogoSlot(block) && !isSampleImageSrc(block.properties.src)) {
        photos.push(block.properties.src);
      }
    }
  }
  return photos;
}

export function buildMcpImagePool({
  ops,
  brandKit,
  libraryImages = [],
}: {
  ops: readonly Operation[];
  brandKit: BrandKit | null;
  libraryImages?: readonly LibraryImageSource[];
}): AgentImagePool {
  const sourceImages = brandKit?.sourceImages ?? [];
  const logoUrl = resolveBrandLogoUrl(brandKit);
  const aspects = new Map<string, number>();
  for (const image of sourceImages) {
    if (image.width !== undefined && image.height !== undefined && image.width > 0 && image.height > 0) {
      aspects.set(image.url, image.width / image.height);
    }
  }
  const pool = buildAgentImagePool({
    draftDoc: createEmptyDocument(),
    sources: {
      libraryImages,
      brandImageUrls: sourceImages.map((image) => image.url),
      brandLogoUrl: logoUrl,
      imageAspects: aspects,
    },
  });
  const callerPhotos = collectCallerPhotos(ops);
  const photos = [
    ...pool.photos.filter((src) => !callerPhotos.includes(src)),
    ...callerPhotos.filter((src, index) => callerPhotos.indexOf(src) === index),
  ];
  return { ...pool, photos, logo: logoUrl };
}

function isSampleImage(block: Block): block is ImageBlock {
  return block.type === "image" && isSampleImageSrc(block.properties.src);
}

/*
  Remove sample images from one section and tidy what they leave empty: a
  column or row that loses its last child goes too, and the columns that stay
  share the row's width in proportion. Returns null when nothing but spacing
  is left in the section.
*/
function removeSampleImages(op: Extract<Operation, { name: "addSection" }>): typeof op | null {
  const children = op.children;
  if (children === undefined || !children.some(isSampleImage)) {
    return op;
  }
  const byId = new Map(children.map((block) => [block.id as string, block]));
  const gone = new Set<string>(children.filter(isSampleImage).map((block) => block.id as string));
  const survivors = (block: Block): string[] =>
    "childrenIds" in block ? block.childrenIds.filter((childId) => !gone.has(childId)) : [];
  let didChange = true;
  while (didChange) {
    didChange = false;
    for (const block of children) {
      const isContainer = block.type === "column" || block.type === "row";
      if (isContainer && !gone.has(block.id) && block.childrenIds.length > 0 && survivors(block).length === 0) {
        gone.add(block.id);
        didChange = true;
      }
    }
  }
  const widths = new Map<string, number>();
  for (const block of children) {
    if (block.type !== "row" || gone.has(block.id)) {
      continue;
    }
    const columns = survivors(block).flatMap((id) => {
      const column = byId.get(id);
      return column?.type === "column" ? [column] : [];
    });
    const total = columns.reduce((sum, column) => sum + (column.properties.widthPercent ?? 0), 0);
    if (columns.length === block.childrenIds.length || total <= 0) {
      continue;
    }
    let assigned = 0;
    columns.forEach((column, index) => {
      const width =
        index === columns.length - 1
          ? 100 - assigned
          : Math.round(((column.properties.widthPercent ?? 0) / total) * 100);
      assigned += width;
      widths.set(column.id, width);
    });
  }
  const keptChildren = children
    .filter((block) => !gone.has(block.id))
    .map((block): Block => {
      const width = widths.get(block.id);
      const withWidth =
        width !== undefined && block.type === "column"
          ? { ...block, properties: { ...block.properties, widthPercent: width } }
          : block;
      return "childrenIds" in withWidth && withWidth.childrenIds.some((id) => gone.has(id))
        ? ({ ...withWidth, childrenIds: survivors(withWidth) } as Block)
        : withWidth;
    });
  const hasContent = keptChildren.some((block) => !["spacer", "row", "column", "divider"].includes(block.type));
  if (!hasContent) {
    return null;
  }
  return { ...op, section: { ...op.section, childrenIds: survivors(op.section) }, children: keptChildren };
}

/*
  Drop whole sections that had nothing but sample images, then shift the
  insert position of every later section so none points past the end.
*/
function dropEmptiedSections({ before, after }: { before: readonly Operation[]; after: readonly (Operation | null)[] }): Operation[] {
  const droppedIndexes: number[] = [];
  after.forEach((op, position) => {
    const original = before[position];
    if (op === null && original?.name === "addSection" && original.index !== undefined) {
      droppedIndexes.push(original.index);
    }
  });
  return after.flatMap((op): Operation[] => {
    if (op === null) {
      return [];
    }
    if (op.name !== "addSection" || op.index === undefined) {
      return [op];
    }
    const shift = droppedIndexes.filter((dropped) => dropped < (op.index ?? 0)).length;
    return [shift === 0 ? op : { ...op, index: (op.index ?? 0) - shift }];
  });
}

export function fillBrandImagesInOps({
  ops,
  brandKit,
  libraryImages = [],
  contentBackgroundColor,
}: {
  ops: Operation[];
  /*
    The theme's content background, so a logo is judged against the band it
    really sits on.
  */
  contentBackgroundColor?: string;
} & BrandImageSources): Operation[] {
  const pool = buildMcpImagePool({ ops, brandKit, libraryImages });
  const filled = fillOperationImages({ ops, pool }).ops;
  const withLogos = settleLogoSlots({
    ops: filled,
    brandKit,
    logoUrl: pool.logo,
    ...(contentBackgroundColor === undefined ? {} : { contentBackgroundColor }),
  });
  const cleaned = withLogos.map((op): Operation | null =>
    op.name === "addSection" ? removeSampleImages(op) : op,
  );
  return dropEmptiedSections({ before: withLogos, after: cleaned });
}
