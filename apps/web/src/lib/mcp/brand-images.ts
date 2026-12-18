import { createEmptyDocument, type Block, type ImageBlock, type Operation } from "@flock/email-sdk";
import type { BrandKit } from "@/lib/brand-kit";
import { isLogoSlot } from "@/lib/brand-logo-blocks";
import {
  buildAgentImagePool,
  fillOperationImages,
  type AgentImagePool,
} from "@/components/studio/chat/agent-image-fill";
import { isSampleImageSrc, type LibraryImageSource } from "@/components/studio/add-blocks/preview-image-fill";
import { buildImageDescriptions, isRendererAssetImage, readImageSlotCopy } from "@/lib/image-slot-match";
import { isFaviconClassUrl } from "@/lib/brand-logo-selection";
import type { ImageHeaderSize } from "@/lib/image-header-size";
import type { ImageFingerprint } from "@/lib/image-fingerprint";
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
     replaced; they count as already placed, so no other slot repeats one.
  2. The brand kit's scraped source images, with their stored sizes, so a wide
     screenshot is not cropped into a fill-row slot.
  3. The caller's library images that belong to the active brand (see
     selectBrandLibraryImages), newest first. A library spans every brand
     the person works on, so a row with nothing tying it to this brand
     never fills a slot. Scraped library rows are skipped as well.
  The logo is the kit's logo only, never another brand's.

  WHICH PHOTO GOES WHERE. The kit's scraped alt text and the library rows'
  alt, name and prompt describe each photo, so a slot titled with a product
  takes the photo of that product and never a photo of a different one
  (lib/image-slot-match, shared with the in-app path). A sent email never
  shows a photo twice: the caller's photos count as already placed, so the
  hero the caller set is not repeated lower down either.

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

/*
  A studio library row: its address and kind, plus what describes it.
*/
export interface DescribedLibraryImage extends LibraryImageSource {
  alt?: string;
  name?: string;
  prompt?: string;
  /*
    The page the row was taken from (logos and social cards a brand scan
    saved). The only record on a row of which brand it came from.
  */
  sourceUrl?: string;
}

function readSiteHost(url: string | undefined): string | null {
  if (url === undefined) {
    return null;
  }
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/*
  WHOSE PHOTO. The library is the person's, not the brand's: batch 04's
  library held eleven brands' uploads, and a Driftwood Oven draft with no
  photos of its own was filled with a Sea Wolf loaf and a Fellow kettle.
  A library row may fill a slot only when something ties it to the active
  brand:
  - it is one of the kit's own images (its photos, logo, logo variants,
    social card or favicon), stored in the library too;
  - it was taken from the brand's own site (its sourceUrl is on the kit's
    site host).
  Library rows carry no brand id, so an upload or a generated image is
  never taken on its own, and without an active brand no row is.
*/
export function selectBrandLibraryImages({
  libraryImages,
  brandKit,
}: {
  libraryImages: readonly DescribedLibraryImage[];
  brandKit: BrandKit | null;
}): DescribedLibraryImage[] {
  if (brandKit === null) {
    return [];
  }
  const kitUrls = new Set([
    ...(brandKit.sourceImages ?? []).map((image) => image.url),
    ...(brandKit.logoVariants ?? []).map((variant) => variant.url),
    ...[brandKit.logoUrl, brandKit.socialImageUrl, brandKit.faviconUrl].filter((url): url is string => url !== undefined),
  ]);
  const siteHost = readSiteHost(brandKit.sourceUrl);
  return libraryImages.filter(
    (image) => kitUrls.has(image.url) || (siteHost !== null && readSiteHost(image.sourceUrl) === siteHost),
  );
}

export interface BrandImageSources {
  brandKit: BrandKit | null;
  /*
    The caller's studio library rows.
  */
  libraryImages?: readonly DescribedLibraryImage[];
}

/*
  WHAT IS NOT A PHOTO. A kit's scraped images include whatever the page
  showed: the logo again (sometimes as a storage copy of it), a social
  network's badge, a cart icon. Batch 03 put Sea Wolf's 250 by 164 wolf
  silhouette into two photo tiles and a tiny Spotify badge into a Starbucks
  row. None of these ever enters the photo pool:
  - the kit's logo, its variants and favicon, by address;
  - drawings: SVG files and inline data images;
  - an image whose description or file name calls it a logo, icon, badge
    or the like, or is only a social network's name;
  - an image smaller than MIN_PHOTO_WIDTH by MIN_PHOTO_HEIGHT, from the
    kit's stored size or, when the kit has none, the size measured from the
    file's header (brand-photo-facts.ts).
*/
const MIN_PHOTO_WIDTH = 300;
const MIN_PHOTO_HEIGHT = 150;
const NOT_A_PHOTO_WORD_PATTERN =
  /(^|[^a-z0-9])(logo|logos|logomark|wordmark|brandmark|lockup|monogram|icon|icons|favicon|sprite|badge|emblem|avatar|placeholder)(?![a-z])/i;
const SOCIAL_NAME_PATTERN =
  /^(spotify|instagram|facebook|tiktok|youtube|twitter|x|pinterest|linkedin|threads|snapchat|whatsapp|vimeo|tumblr|yelp|apple music|apple podcasts|soundcloud|discord|reddit|twitch|bluesky|mastodon|email|e-mail|mail)( (icon|logo|link|badge))?$/i;

function readFileName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    return url.split(/[?#]/)[0]?.split("/").pop() ?? "";
  }
}

export function isPhotoForPool({
  url,
  alt,
  width,
  height,
  facts,
  logoUrls = [],
}: {
  url: string;
  alt?: string;
  width?: number;
  height?: number;
  facts?: ImageHeaderSize;
  logoUrls?: readonly string[];
}): boolean {
  if (logoUrls.includes(url) || url.startsWith("data:") || isFaviconClassUrl(url)) {
    return false;
  }
  const fileName = readFileName(url);
  if (/\.svg$/i.test(fileName) || facts?.format === "svg") {
    return false;
  }
  const description = (alt ?? "").trim();
  if (NOT_A_PHOTO_WORD_PATTERN.test(fileName) || NOT_A_PHOTO_WORD_PATTERN.test(description)) {
    return false;
  }
  if (SOCIAL_NAME_PATTERN.test(description) || SOCIAL_NAME_PATTERN.test(fileName.replace(/\.[a-z0-9]{2,5}$/i, ""))) {
    return false;
  }
  const knownWidth = width ?? facts?.width;
  const knownHeight = height ?? facts?.height;
  if (knownWidth !== undefined && knownHeight !== undefined && (knownWidth < MIN_PHOTO_WIDTH || knownHeight < MIN_PHOTO_HEIGHT)) {
    return false;
  }
  return true;
}

function collectCallerPhotos(ops: readonly Operation[]): string[] {
  const photos: string[] = [];
  for (const op of ops) {
    if (op.name !== "addSection" || op.children === undefined) {
      continue;
    }
    for (const block of op.children) {
      if (
        block.type === "image" &&
        !isLogoSlot(block) &&
        !isRendererAssetImage(block) &&
        !isSampleImageSrc(block.properties.src)
      ) {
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
  imageFacts,
  siblingPhotos = [],
}: {
  ops: readonly Operation[];
  brandKit: BrandKit | null;
  libraryImages?: readonly DescribedLibraryImage[];
  /*
    Sizes measured from the files' headers, for images the kit stored
    without one (see brand-photo-facts.ts).
  */
  imageFacts?: ReadonlyMap<string, ImageHeaderSize & { fingerprint?: ImageFingerprint }>;
  /*
    Photos the caller set in the other drafts of the same call. A draft the
    caller gave no photo can show one of them rather than none.
  */
  siblingPhotos?: readonly string[];
}): AgentImagePool {
  const logoUrl = resolveBrandLogoUrl(brandKit);
  const logoUrls = [
    ...(logoUrl === null ? [] : [logoUrl]),
    ...(brandKit?.logoUrl === undefined ? [] : [brandKit.logoUrl]),
    ...(brandKit?.logoVariants ?? []).map((variant) => variant.url),
    ...(brandKit?.faviconUrl === undefined ? [] : [brandKit.faviconUrl]),
  ];
  const sourceImages = (brandKit?.sourceImages ?? []).filter((image) =>
    isPhotoForPool({ ...image, facts: imageFacts?.get(image.url), logoUrls }),
  );
  const photoLibraryImages = selectBrandLibraryImages({ libraryImages, brandKit }).filter(
    (image) =>
      image.kind === "logo" ||
      isPhotoForPool({ url: image.url, alt: image.alt ?? image.name, facts: imageFacts?.get(image.url), logoUrls }),
  );
  const aspects = new Map<string, number>();
  for (const image of sourceImages) {
    const width = image.width ?? imageFacts?.get(image.url)?.width;
    const height = image.height ?? imageFacts?.get(image.url)?.height;
    if (width !== undefined && height !== undefined && width > 0 && height > 0) {
      aspects.set(image.url, width / height);
    }
  }
  for (const src of siblingPhotos) {
    const facts = imageFacts?.get(src);
    if (facts?.width !== undefined && facts.height !== undefined && facts.width > 0 && facts.height > 0) {
      aspects.set(src, facts.width / facts.height);
    }
  }
  const pool = buildAgentImagePool({
    draftDoc: createEmptyDocument(),
    sources: {
      libraryImages: photoLibraryImages,
      brandImageUrls: [
        ...sourceImages.map((image) => image.url),
        ...siblingPhotos.filter((src) => isPhotoForPool({ url: src, facts: imageFacts?.get(src), logoUrls })),
      ],
      brandLogoUrl: logoUrl,
      imageAspects: aspects,
      imageDescriptions: buildImageDescriptions({ sourceImages, libraryImages: photoLibraryImages }),
      ...(imageFacts === undefined
        ? {}
        : {
            imageFingerprints: new Map(
              [...imageFacts].flatMap(([url, facts]) => (facts.fingerprint === undefined ? [] : [[url, facts.fingerprint] as const])),
            ),
          }),
      ...(brandKit === null ? {} : { brandName: brandKit.name }),
    },
  });
  const callerPhotos = collectCallerPhotos(ops);
  const photos = pool.photos.filter((src) => !callerPhotos.includes(src));
  const placedPhotos = callerPhotos.filter((src, index) => callerPhotos.indexOf(src) === index);
  return {
    ...pool,
    photos,
    logo: logoUrl,
    shouldNeverRepeatPhotos: true,
    ...(placedPhotos.length === 0 ? {} : { placedPhotos }),
  };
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
  /*
    A tile that lost its photo beside tiles that kept theirs (a product row
    where one product had no matching photo) sits its copy at the bottom, so
    its name lines up with its neighbours' names under their photos instead
    of floating at the top of the row.
  */
  const hasImage = (block: Block): boolean =>
    block.type === "image"
      ? !gone.has(block.id)
      : survivors(block).some((id) => {
          const child = byId.get(id);
          return child !== undefined && hasImage(child);
        });
  const lostImage = (block: Block): boolean =>
    "childrenIds" in block &&
    block.childrenIds.some((id) => {
      if (gone.has(id)) return true;
      const child = byId.get(id);
      return child !== undefined && lostImage(child);
    });
  const bottomAligned = new Set<string>();
  for (const block of children) {
    if (block.type !== "row" || gone.has(block.id)) continue;
    const columns = survivors(block).flatMap((id) => {
      const column = byId.get(id);
      return column?.type === "column" ? [column] : [];
    });
    if (!columns.some(hasImage)) continue;
    for (const column of columns) {
      if (!hasImage(column) && lostImage(column)) bottomAligned.add(column.id);
    }
  }
  const keptChildren = children
    .filter((block) => !gone.has(block.id))
    .map((block): Block => {
      const width = widths.get(block.id);
      const withWidth =
        block.type === "column" && (width !== undefined || bottomAligned.has(block.id))
          ? {
              ...block,
              properties: {
                ...block.properties,
                ...(width === undefined ? {} : { widthPercent: width }),
                ...(bottomAligned.has(block.id) ? { verticalAlign: "bottom" as const } : {}),
              },
            }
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

/*
  A SECTION OF TILES IS RE-CUT TO THE PHOTOS IT HAS. Three product or
  feature tiles where one photo was left out (no photo in the pool matched
  its caption, and no neutral one was left) read as broken: batch 03 showed
  one shoe over three captions and a gap beside two photos. Removing the
  photos that were found instead cost the email its images. So the section
  is re-cut around what it has, and every photo stays with its own caption:
  - tiles side by side in one row: the tiles with photos form the photo
    row, and the rest follow as a row of text tiles; a single photo sits
    beside the other tiles' copy as a short text list;
  - tiles stacked as photo-and-copy rows: the rows with photos come first
    and the rest follow as text rows.
  The fill already offers a tile every neutral brand photo before leaving it
  empty. Tiles are the photo slots of a section that each carry their own
  title (a trio, image rows, a product grid), the reading the caption
  matcher uses.
*/
const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

function allocateBlockId({ prefix, seed, takenIds }: { prefix: string; seed: string; takenIds: Set<string> }): string {
  let suffix = seed.slice(-4).padStart(4, "0");
  for (let attempt = 0; takenIds.has(`${prefix}_${suffix}`); attempt += 1) {
    suffix = suffix.slice(1) + ID_ALPHABET[(attempt * 7 + suffix.charCodeAt(0)) % ID_ALPHABET.length];
  }
  takenIds.add(`${prefix}_${suffix}`);
  return `${prefix}_${suffix}`;
}

function splitWidths(count: number): number[] {
  const base = Math.floor(100 / count);
  return Array.from({ length: count }, (_, index) => (index === count - 1 ? 100 - base * (count - 1) : base));
}

function recutSection({
  op,
  takenIds,
}: {
  op: Extract<Operation, { name: "addSection" }>;
  takenIds: Set<string>;
}): Operation {
  const children = op.children ?? [];
  const tiles = getTiles(op);
  const emptyTiles = tiles.filter((tile) => isSampleImageSrc(tile.properties.src));
  if (tiles.length < 2 || emptyTiles.length === 0 || emptyTiles.length === tiles.length) {
    return op;
  }
  const byId = new Map<string, Block>(children.map((block) => [block.id, block]));
  const columnOf = (tile: ImageBlock): Block | undefined => (tile.parentId === null ? undefined : byId.get(tile.parentId));
  const rowOf = (tile: ImageBlock): Block | undefined => {
    const column = columnOf(tile);
    return column?.parentId === null || column === undefined ? undefined : byId.get(column.parentId);
  };
  const rows = tiles.map(rowOf);
  if (rows.some((row) => row?.type !== "row")) {
    return op;
  }
  const isOneRow = rows.every((row) => row!.id === rows[0]!.id);
  const replaced = new Map<string, Block>();
  const added: Block[] = [];
  const removed = new Set<string>();
  let sectionChildrenIds = [...op.section.childrenIds] as string[];

  if (isOneRow) {
    const row = rows[0]! as Extract<Block, { type: "row" }>;
    const tileColumns = tiles.map((tile) => columnOf(tile)!);
    if (tileColumns.some((column) => column.type !== "column") || new Set(tileColumns.map((column) => column.id)).size !== tiles.length) {
      return op;
    }
    const isFilled = (column: Block): boolean => !emptyTiles.some((tile) => tile.parentId === column.id);
    const filledColumns = row.childrenIds.map((id) => byId.get(id)!).filter((column) => column !== undefined && isFilled(column));
    const emptyColumns = row.childrenIds.map((id) => byId.get(id)!).filter((column) => column !== undefined && !isFilled(column));
    const withWidth = ({ column, widthPercent, verticalAlign }: { column: Block; widthPercent: number; verticalAlign?: "top" | "middle" }): Block =>
      ({
        ...column,
        properties: { ...column.properties, widthPercent, ...(verticalAlign === undefined ? {} : { verticalAlign }) },
      }) as Block;
    if (filledColumns.length >= 2) {
      const photoWidths = splitWidths(filledColumns.length);
      filledColumns.forEach((column, index) => replaced.set(column.id, withWidth({ column, widthPercent: photoWidths[index]! })));
      const textRowId = allocateBlockId({ prefix: "row", seed: row.id, takenIds });
      const spacerId = allocateBlockId({ prefix: "spc", seed: row.id, takenIds });
      const textWidths = splitWidths(emptyColumns.length);
      emptyColumns.forEach((column, index) =>
        replaced.set(column.id, { ...withWidth({ column, widthPercent: textWidths[index]! }), parentId: textRowId } as Block),
      );
      replaced.set(row.id, { ...row, childrenIds: filledColumns.map((column) => column.id) } as Block);
      added.push(
        { id: spacerId, type: "spacer", parentId: row.parentId, childrenIds: [], properties: { height: 16 } } as unknown as Block,
        { id: textRowId, type: "row", parentId: row.parentId, childrenIds: emptyColumns.map((column) => column.id), properties: { ...row.properties } } as unknown as Block,
      );
      sectionChildrenIds = sectionChildrenIds.flatMap((id) => (id === row.id ? [id, spacerId, textRowId] : [id]));
    } else {
      const photoColumn = filledColumns[0]!;
      const listColumnId = allocateBlockId({ prefix: "col", seed: photoColumn.id, takenIds });
      const listIds: string[] = [];
      for (const column of emptyColumns) {
        removed.add(column.id);
        for (const id of "childrenIds" in column ? column.childrenIds : []) {
          const child = byId.get(id);
          if (child === undefined) continue;
          if (child.type === "image") {
            removed.add(child.id);
            continue;
          }
          listIds.push(child.id);
          replaced.set(child.id, { ...child, parentId: listColumnId } as Block);
        }
      }
      replaced.set(photoColumn.id, withWidth({ column: photoColumn, widthPercent: 45, verticalAlign: "middle" }));
      added.push({
        id: listColumnId,
        type: "column",
        parentId: row.id,
        childrenIds: listIds,
        properties: { widthPercent: 55, verticalAlign: "middle" },
      } as unknown as Block);
      replaced.set(row.id, { ...row, childrenIds: [photoColumn.id, listColumnId] } as Block);
    }
  } else {
    if (rows.some((row) => row!.parentId !== op.section.id)) {
      return op;
    }
    const tileRowIds = tiles.map((_, index) => rows[index]!.id);
    const filledRowIds = tileRowIds.filter((id, index) => !isSampleImageSrc(tiles[index]!.properties.src));
    const emptyRowIds = tileRowIds.filter((id, index) => isSampleImageSrc(tiles[index]!.properties.src));
    const ordered = [...filledRowIds, ...emptyRowIds];
    let next = 0;
    sectionChildrenIds = sectionChildrenIds.map((id) => (tileRowIds.includes(id) ? ordered[next++]! : id));
  }

  const nextChildren = [
    ...children.filter((block) => !removed.has(block.id)).map((block) => replaced.get(block.id) ?? block),
    ...added,
  ];
  return {
    ...op,
    section: { ...op.section, childrenIds: sectionChildrenIds } as typeof op.section,
    children: nextChildren,
  } as Operation;
}

/*
  A SECTION THE CALLER WROTE AS TEXT STAYS TEXT unless every tile gets a
  photo. Composition re-cuts text tiles as photo tiles when photos are left
  over (rules 7 and 8), before the fill knows which photo fits which
  caption. Batch 04's Starbucks feature row got photos on two of its three
  tiles in every draft and left the third alone on a row under them: the
  re-cut above makes sense for a photo section the caller asked for, not
  for copy the caller wrote without photos. So when a re-cut section's
  tiles are only partly filled, every tile goes back to its sample and the
  sample removal leaves the caller's text tiles.
*/
function getTiles(op: Extract<Operation, { name: "addSection" }>): ImageBlock[] {
  const children = op.children ?? [];
  return children.filter(
    (block): block is ImageBlock =>
      block.type === "image" &&
      !isLogoSlot(block) &&
      !isRendererAssetImage(block) &&
      readImageSlotCopy({ image: block, section: op.section, children }).title.length > 0,
  );
}

function keepPartlyFilledTextSections({
  before,
  after,
  addedPhotoSectionIds,
}: {
  before: readonly Operation[];
  after: readonly Operation[];
  addedPhotoSectionIds: ReadonlySet<string>;
}): Operation[] {
  if (addedPhotoSectionIds.size === 0) {
    return [...after];
  }
  const sampleSrcById = new Map<string, string>();
  for (const op of before) {
    if (op.name !== "addSection" || !addedPhotoSectionIds.has(op.section.id)) continue;
    for (const block of op.children ?? []) {
      if (isSampleImage(block)) sampleSrcById.set(block.id, block.properties.src);
    }
  }
  return after.map((op) => {
    if (op.name !== "addSection" || !addedPhotoSectionIds.has(op.section.id)) return op;
    const tiles = getTiles(op);
    if (tiles.length < 2 || tiles.every((tile) => !isSampleImageSrc(tile.properties.src))) return op;
    const tileIds = new Set(tiles.map((tile) => tile.id));
    return {
      ...op,
      children: (op.children ?? []).map((block): Block => {
        const sample = sampleSrcById.get(block.id);
        return block.type === "image" && tileIds.has(block.id) && sample !== undefined
          ? { ...block, properties: { ...block.properties, src: sample } }
          : block;
      }),
    };
  });
}

function recutPartialTileSections(ops: readonly Operation[]): Operation[] {
  const takenIds = new Set<string>();
  for (const op of ops) {
    if (op.name !== "addSection") continue;
    takenIds.add(op.section.id);
    for (const block of op.children ?? []) takenIds.add(block.id);
  }
  return ops.map((op) => (op.name === "addSection" && op.children !== undefined ? recutSection({ op, takenIds }) : op));
}

export function fillBrandImagesInOps({
  ops,
  brandKit,
  libraryImages = [],
  imageFacts,
  siblingPhotos,
  contentBackgroundColor,
  addedPhotoSectionIds = [],
}: {
  ops: Operation[];
  /*
    ComposedDraft.addedPhotoSectionIds: sections the caller wrote without
    photos that composition re-cut to carry them.
  */
  addedPhotoSectionIds?: readonly string[];
  /*
    The theme's content background, so a logo is judged against the band it
    really sits on.
  */
  contentBackgroundColor?: string;
  imageFacts?: ReadonlyMap<string, ImageHeaderSize & { fingerprint?: ImageFingerprint }>;
  siblingPhotos?: readonly string[];
} & BrandImageSources): Operation[] {
  const pool = buildMcpImagePool({
    ops,
    brandKit,
    libraryImages,
    ...(imageFacts === undefined ? {} : { imageFacts }),
    ...(siblingPhotos === undefined ? {} : { siblingPhotos }),
  });
  const filled = recutPartialTileSections(
    keepPartlyFilledTextSections({
      before: ops,
      after: fillOperationImages({ ops, pool }).ops,
      addedPhotoSectionIds: new Set(addedPhotoSectionIds),
    }),
  );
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
