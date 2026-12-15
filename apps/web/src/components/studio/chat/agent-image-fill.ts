import { generateBlockId, ROOT_BLOCK_ID, type Block, type EmailDocument, type ImageBlock, type Operation } from "@flock/email-sdk";
import { isLogoSlot } from "@/lib/brand-logo-blocks";
import type { ImageFingerprint } from "@/lib/image-fingerprint";
import { guardImageCrop, type ImageSafeZone } from "@flock/email-sdk";
import {
  getPhotoSubjects,
  isLogoLikeImage,
  isProductSection,
  keepRealPhotos,
  planOverlayPlacement,
  scoreCropClip,
  scoreOverlayRisk,
  scoreRepetition,
  type ImageChoiceFacts,
  type OverlayPlacement,
  type PlacedPhoto,
  type SubjectBox,
} from "./agent-image-choice";
import {
  buildSlotMatcher,
  isRendererAssetImage,
  isRendererAssetSrc,
  NEUTRAL_MATCH,
  readImageSlotCopy,
  readSectionCopy,
  type ImageSlot,
  type SlotMatch,
} from "@/lib/image-slot-match";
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

  Logo slots take the draft's logo, else the kit's logo (useBrandLogo: in
  use as soon as the scan saves it), else the newest library logo.
*/

const LIBRARY_PHOTO_KINDS: ReadonlySet<string> = new Set(["uploaded", "generated"]);

function unique(sources: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const src of sources) {
    if (isSampleImageSrc(src) || isRendererAssetSrc(src) || !src.startsWith("https://") || seen.has(src)) continue;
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
  /*
    Natural width / height of the images measured so far, by URL. An image
    not in the map has not loaded yet and is treated as fitting any slot.
  */
  imageAspects?: ReadonlyMap<string, number>;
  /*
    Visual fingerprints of the images measured so far, by URL (see
    lib/image-fingerprint). An image without one is compared by address only.
  */
  imageFingerprints?: ReadonlyMap<string, ImageFingerprint>;
  /*
    The kit's other logo variants (inverse, mark, wordmark): never a photo.
  */
  brandLogoVariantUrls?: readonly string[];
  /*
    Faces and people found in each photo, by URL, when known some other way
    than the photo's safe zone (whose faces are used otherwise).
  */
  imageSubjects?: ReadonlyMap<string, readonly SubjectBox[]>;
  /*
    What one analysis of each image found (lib/image-regions), by URL.
  */
  imageSafeZones?: ReadonlyMap<string, ImageSafeZone>;
  /*
    What each photo shows, by URL: the kit's scraped alt text, a library
    image's alt, name or prompt. Slots match photos to their copy with it
    (lib/image-slot-match).
  */
  imageDescriptions?: ReadonlyMap<string, string>;
  brandName?: string;
}

export const EMPTY_AGENT_IMAGE_SOURCES: AgentImageSources = {
  libraryImages: [],
  brandImageUrls: [],
  brandLogoUrl: null,
};

/*
  The pool plus what is known of each photo: its shape, its fingerprint,
  which addresses are logos and where people are (see agent-image-choice).
*/
export interface AgentImagePool extends PreviewImagePool, ImageChoiceFacts {
  /*
    Photos already in the email the new sections join, so a scaffolded
    section does not repeat what is on screen.
  */
  placedPhotos?: readonly string[];
  /*
    True for an email that goes out as built (the MCP path): a photo is
    never placed twice, and a slot with nothing fresh left keeps its sample.
  */
  shouldNeverRepeatPhotos?: boolean;
}

/*
  An image this much wider than tall (a product UI screenshot, a banner) is
  WIDE. A fill-row slot (the photo half of a split hero or product row) is
  cropped to the height of the copy beside it, usually close to square or
  taller, so a wide image loses its sides: a screenshot cut to its middle
  third. Fill-row slots prefer images that are not wide, and a wide image
  that does land there is shown whole instead of cropped.
*/
export const WIDE_IMAGE_ASPECT = 1.35;

function isWideImage(pool: AgentImagePool, src: string): boolean {
  const aspect = pool.aspects?.get(src);
  return aspect !== undefined && aspect >= WIDE_IMAGE_ASPECT;
}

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
}): AgentImagePool {
  const draft = collectDraftImagesForAgent(draftDoc);
  const libraryPhotos = sources.libraryImages
    .filter((asset) => LIBRARY_PHOTO_KINDS.has(asset.kind))
    .map((asset) => asset.url);
  const libraryLogos = sources.libraryImages
    .filter((asset) => asset.kind === "logo")
    .map((asset) => asset.url);
  const fresh = [...sources.brandImageUrls, ...libraryPhotos];
  const safeZones = sources.imageSafeZones;
  const photos = keepRealPhotos({
    facts: safeZones === undefined ? {} : { safeZones },
    photos: shouldPreferUnusedImages
      ? unique([...fresh.filter((src) => !draft.photos.includes(src)), ...draft.photos])
      : unique([...draft.photos, ...fresh]),
  });
  /*
    An analysed image's size stands in for one the browser has not measured.
  */
  const aspects = new Map(sources.imageAspects ?? []);
  for (const [src, safeZone] of safeZones ?? []) {
    if (!aspects.has(src) && safeZone.width > 0 && safeZone.height > 0) aspects.set(src, safeZone.width / safeZone.height);
  }
  const logos = unique([
    ...draft.logos,
    ...(sources.brandLogoUrl === null ? [] : [sources.brandLogoUrl]),
    ...libraryLogos,
  ]);
  const logoUrls = [...logos, ...(sources.brandLogoVariantUrls ?? [])];
  return {
    photos,
    logo: logos[0] ?? null,
    ...(logoUrls.length === 0 ? {} : { logoUrls }),
    ...(shouldPreferUnusedImages && draft.photos.length > 0 ? { placedPhotos: draft.photos } : {}),
    ...(sources.imageAspects === undefined && aspects.size === 0 ? {} : { aspects }),
    ...(safeZones === undefined ? {} : { safeZones }),
    ...(sources.imageFingerprints === undefined ? {} : { fingerprints: sources.imageFingerprints }),
    ...(sources.imageSubjects === undefined ? {} : { subjects: sources.imageSubjects }),
    ...(sources.imageDescriptions === undefined ? {} : { descriptions: sources.imageDescriptions }),
    ...(sources.brandName === undefined ? {} : { brandName: sources.brandName }),
  };
}

/*
  Is this image the email's logo? One rule for the whole app, kept in
  lib/brand-logo-blocks.ts so brand propagation uses it too. Re-exported here
  for the existing callers.
*/
export { isLogoSlot };

/*
  The draft's photos (bottom-up, most recently added first) and logos. A
  logo is an image marked role "logo" OR one whose alt text ends in "logo":
  many drafts (the starter email included) carry an unmarked "Flock logo",
  and handing it out as a product photo, or losing it from the header of a
  redesign, are both wrong.
*/
export function collectDraftImagesForAgent(doc: EmailDocument): { photos: string[]; logos: string[] } {
  const images: ImageBlock[] = [];
  const visit = (blockId: string): void => {
    const block = doc[blockId];
    if (block === undefined) return;
    if (block.type === "image") {
      /*
        A shaped divider is drawn by the renderer, not a photo or a logo.
      */
      if (!isRendererAssetImage(block)) images.push(block);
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

interface Candidate {
  src: string;
  offset: number;
}

/*
  The photos a slot may take, in hand-out order from the cursor, minus the
  ones already in this section.
*/
function listCandidates({
  pool,
  cursor,
  usedInSection,
}: {
  pool: AgentImagePool;
  cursor: number;
  usedInSection: ReadonlySet<string>;
}): Candidate[] {
  const candidates: Candidate[] = [];
  for (let offset = 0; offset < pool.photos.length; offset += 1) {
    const src = pool.photos[(cursor + offset) % pool.photos.length]!;
    if (!usedInSection.has(src)) candidates.push({ src, offset });
  }
  return candidates;
}

/*
  The candidate with the lowest score, earliest in hand-out order on a tie.
  Scores compare element by element, most important first.
*/
function pickBest(candidates: readonly Candidate[], score: (candidate: Candidate) => readonly number[]): Candidate | undefined {
  let best: { candidate: Candidate; key: readonly number[] } | undefined;
  for (const candidate of candidates) {
    const key = score(candidate);
    if (best === undefined || isLowerKey(key, best.key)) best = { candidate, key };
  }
  return best?.candidate;
}

function isLowerKey(left: readonly number[], right: readonly number[]): boolean {
  for (let index = 0; index < left.length; index += 1) {
    if (left[index]! !== right[index]!) return left[index]! < right[index]!;
  }
  return false;
}

function hasSampleBackground(section: Block): boolean {
  const properties = section.properties as { backgroundImageUrl?: unknown; backgroundOverlay?: unknown };
  return (
    typeof properties.backgroundImageUrl === "string" &&
    properties.backgroundOverlay !== undefined &&
    isSampleImageSrc(properties.backgroundImageUrl)
  );
}

/*
  The share of the section's width the type keeps to when people take the
  other side of the photo. The rest is an empty gutter column.
*/
export const OVERLAY_TEXT_COLUMN_PERCENT = 58;

/*
  Keep the overlay's type off people on one side of the photo: the section's
  own leaves move into a column on the free side, left-aligned, beside an
  empty gutter column over the people. Percentage table columns are the
  renderer's base layout, safe in every client, and short hero copy keeps
  its columns on phones (only running copy stacks, see the SDK's
  render/mobile), so the people stay clear at 390px too.
*/
function layoutOverlayForSubjects({
  section,
  children,
  placement,
}: {
  section: Block;
  children: readonly Block[];
  placement: OverlayPlacement;
}): { section: Block; children: Block[] } {
  if (placement.textSide === undefined) return { section, children: [...children] };
  const ownIds = (section as { childrenIds?: readonly string[] }).childrenIds ?? [];
  const ownIdSet = new Set(ownIds);
  const rowId = generateBlockId("row");
  const textColumnId = generateBlockId("column");
  const gutterColumnId = generateBlockId("column");
  const spacerId = generateBlockId("spacer");
  const textColumn = {
    id: textColumnId,
    type: "column",
    parentId: rowId,
    childrenIds: [...ownIds],
    properties: { widthPercent: OVERLAY_TEXT_COLUMN_PERCENT, verticalAlign: "middle" },
  } as Block;
  const gutterColumn = {
    id: gutterColumnId,
    type: "column",
    parentId: rowId,
    childrenIds: [spacerId],
    properties: { widthPercent: 100 - OVERLAY_TEXT_COLUMN_PERCENT },
  } as Block;
  const spacer = { id: spacerId, type: "spacer", parentId: gutterColumnId, childrenIds: [], properties: { height: 1 } } as Block;
  const row = {
    id: rowId,
    type: "row",
    parentId: section.id,
    childrenIds: placement.textSide === "left" ? [textColumnId, gutterColumnId] : [gutterColumnId, textColumnId],
    properties: {},
  } as Block;
  const moved = children.map((block): Block => {
    if (!ownIdSet.has(block.id)) return block;
    const reparented = { ...block, parentId: textColumnId } as Block;
    if (reparented.type === "text") return { ...reparented, properties: { ...reparented.properties, textAlign: placement.textAlign } };
    if (reparented.type === "button") return { ...reparented, properties: { ...reparented.properties, align: placement.textAlign } };
    return reparented;
  });
  return {
    section: { ...section, childrenIds: [rowId] } as Block,
    children: [row, textColumn, gutterColumn, spacer, ...moved],
  };
}

/*
  Every photo slot of the batch with its copy, so each slot knows which
  photos the other slots name (see lib/image-slot-match).
*/
function collectImageSlots(ops: readonly Operation[]): ImageSlot[] {
  const slots: ImageSlot[] = [];
  for (const op of ops) {
    if (op.name !== "addSection" || op.children === undefined) continue;
    const children = op.children;
    const photoSlots = collectSectionImages(op.section, children)
      .filter((image) => !isLogoSlot(image) && !isRendererAssetImage(image))
      .map((image) => ({ id: image.id, copy: readImageSlotCopy({ image, section: op.section, children }) }));
    const titledCount = photoSlots.filter((slot) => slot.copy.title.length > 0).length;
    const isProductNamed = isProductSection(children) || titledCount >= 2;
    for (const slot of photoSlots) {
      const hasName = slot.copy.title.length > 0 || slot.copy.alt.length > 0;
      slots.push({ ...slot, isProductNamed: isProductNamed && hasName });
    }
    if (hasSampleBackground(op.section)) {
      slots.push({ id: op.section.id, copy: readSectionCopy({ section: op.section, children }), isProductNamed: false });
    }
  }
  return slots;
}

/*
  Swap sample images in every addSection op for the pool's images. Photos are
  handed out in order across the whole batch (one email); once the pool runs
  out it starts over, but never repeats a photo inside one section (a gallery
  of the same picture four times reads as broken; that slot keeps its sample)
  and never repeats the email's hero (the first photo the batch places when
  it builds a whole email) further down. With `shouldNeverRepeatPhotos` (a
  sent email, the MCP path) no shot repeats at all.

  Each slot takes the first photo in hand-out order that scores best on, in
  order: not logo-like, not the same shot as a photo already in the email,
  how well it matches the slot's copy (lib/image-slot-match: a slot naming a
  product never takes a photo of a different product), not a lookalike of a
  photo already in the email (see agent-image-choice, product sets allowed
  lookalikes) and, for a fill-row slot, not WIDE. When every photo left is
  wide, a fill-row slot takes one and drops fillRow so the image shows whole
  beside the copy instead of losing its sides.

  A section painted with a sample photo under a scrim (hero-overlay) gets a
  photo too, never a logo-like one, preferring one with nobody under the
  type; with people to one side the type is set against the other side.

  Returns the same op objects when nothing changes.
*/
export function fillOperationImages({
  ops,
  pool,
}: {
  ops: readonly Operation[];
  pool: AgentImagePool;
}): ImageFillResult {
  let nextPhotoIndex = 0;
  let filledImageCount = 0;
  const placed: PlacedPhoto[] = (pool.placedPhotos ?? []).map((src) => ({ src, isProductSlot: false }));
  const isWholeEmail = placed.length === 0;
  let hero: PlacedPhoto | undefined;
  const matcher = buildSlotMatcher({
    slots: collectImageSlots(ops),
    ...(pool.descriptions === undefined ? {} : { descriptions: pool.descriptions }),
    ...(pool.brandName === undefined ? {} : { brandName: pool.brandName }),
  });
  function isRepeatOfHero(src: string): boolean {
    return hero !== undefined && scoreRepetition({ facts: pool, src, isProductSlot: false, placed: [hero] }) === 2;
  }
  function listSlotCandidates({ slotId, usedInSection }: { slotId: string; usedInSection: ReadonlySet<string> }): {
    candidates: Candidate[];
    matches: Map<string, SlotMatch>;
  } {
    const matches = new Map<string, SlotMatch>();
    const candidates = listCandidates({ pool, cursor: nextPhotoIndex, usedInSection }).filter((candidate) => {
      if (isRepeatOfHero(candidate.src)) return false;
      if (pool.shouldNeverRepeatPhotos === true && scoreRepetition({ facts: pool, src: candidate.src, isProductSlot: false, placed }) === 2) {
        return false;
      }
      const match = matcher.match({ slotId, src: candidate.src });
      matches.set(candidate.src, match);
      return !match.isExcluded;
    });
    return { candidates, matches };
  }
  const filledOps = ops.map((op): Operation => {
    if (op.name !== "addSection" || op.children === undefined) return op;
    const replacements = new Map<string, { src: string; shouldShowWhole: boolean }>();
    const usedInSection = new Set<string>();
    const isProductSlot = isProductSection(op.children);
    function take(chosen: Candidate, candidates: readonly Candidate[]): void {
      /*
        Only the in-order pick advances the cursor; a photo skipped for this
        slot stays next in line for the following slot.
      */
      if (chosen === candidates[0]) nextPhotoIndex += chosen.offset + 1;
      usedInSection.add(chosen.src);
      const photo = { src: chosen.src, isProductSlot };
      if (isWholeEmail && hero === undefined) hero = photo;
      placed.push(photo);
    }

    let section = op.section;
    let children: readonly Block[] = op.children;
    if (hasSampleBackground(op.section) && pool.photos.length > 0) {
      const listed = listSlotCandidates({ slotId: op.section.id, usedInSection });
      const candidates = listed.candidates.filter((candidate) => !isLogoLikeImage({ facts: pool, src: candidate.src }));
      const chosen = pickBest(candidates, (candidate) => {
        const match = listed.matches.get(candidate.src) ?? NEUTRAL_MATCH;
        const repetition = scoreRepetition({ facts: pool, src: candidate.src, isProductSlot, placed });
        return [
          repetition === 2 ? 1 : 0,
          scoreOverlayRisk({ facts: pool, src: candidate.src }) === 3 ? 1 : 0,
          match.tier,
          -match.strength,
          repetition,
          scoreOverlayRisk({ facts: pool, src: candidate.src }),
          planOverlayPlacement(getPhotoSubjects({ facts: pool, src: candidate.src })).faceRisk,
        ];
      });
      if (chosen !== undefined) {
        take(chosen, candidates);
        const placement = planOverlayPlacement(getPhotoSubjects({ facts: pool, src: chosen.src }));
        section = {
          ...op.section,
          properties: {
            ...op.section.properties,
            backgroundImageUrl: chosen.src,
            backgroundPosition: placement.backgroundPosition,
          },
        } as typeof op.section;
        ({ section, children } = layoutOverlayForSubjects({ section, children, placement }) as {
          section: typeof op.section;
          children: Block[];
        });
        filledImageCount += 1;
      }
    }

    for (const image of collectSectionImages(section, children)) {
      if (!isSampleImageSrc(image.properties.src)) continue;
      if (isLogoSlot(image)) {
        if (pool.logo === null) continue;
        usedInSection.add(pool.logo);
        replacements.set(image.id, { src: pool.logo, shouldShowWhole: false });
        continue;
      }
      if (pool.photos.length === 0) continue;
      const isFillSlot = image.properties.fillRow !== undefined;
      const { candidates, matches } = listSlotCandidates({ slotId: image.id, usedInSection });
      const chosen = pickBest(candidates, (candidate) => {
        const match = matches.get(candidate.src) ?? NEUTRAL_MATCH;
        const repetition = scoreRepetition({ facts: pool, src: candidate.src, isProductSlot, placed });
        return [
          isLogoLikeImage({ facts: pool, src: candidate.src }) ? 1 : 0,
          repetition === 2 ? 1 : 0,
          match.tier,
          -match.strength,
          scoreCropClip({ facts: pool, src: candidate.src, slot: image.properties }),
          repetition,
          isFillSlot && isWideImage(pool, candidate.src) ? 1 : 0,
        ];
      });
      if (chosen === undefined) continue;
      take(chosen, candidates);
      replacements.set(image.id, {
        src: chosen.src,
        shouldShowWhole: isFillSlot && isWideImage(pool, chosen.src),
      });
    }
    if (replacements.size === 0 && section === op.section) return op;
    filledImageCount += replacements.size;
    return {
      ...op,
      section,
      children: children.map((block) => {
        const replacement = replacements.get(block.id);
        if (replacement === undefined || block.type !== "image") return block;
        const properties = { ...block.properties, src: replacement.src };
        if (replacement.shouldShowWhole) delete properties.fillRow;
        /*
          The crop guard (SDK actions/safe-zone-guard): a mask that would cut
          the photo's text, a face or a logo slides or becomes a rounded
          rectangle.
        */
        const guarded = guardImageCrop({ properties, safeZone: pool.safeZones?.get(replacement.src) });
        return { ...block, properties: guarded.properties };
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
  pool: AgentImagePool;
}): Operation[] {
  if (appliedOp.name !== "addSection") return [];
  const { ops } = fillOperationImages({ ops: [appliedOp], pool });
  const filled = ops[0];
  if (filled === undefined || filled === appliedOp || filled.name !== "addSection") return [];
  const before = new Map([appliedOp.section, ...(appliedOp.children ?? [])].map((block) => [block.id, block]));
  const after = [filled.section, ...(filled.children ?? [])];
  const byId = new Map(after.map((block) => [block.id, block]));
  function indexInParent(block: Block): number {
    const parent = block.parentId === null ? undefined : byId.get(block.parentId);
    return Math.max(0, ((parent as { childrenIds?: readonly string[] } | undefined)?.childrenIds ?? []).indexOf(block.id));
  }
  /*
    Blocks the fill created (the overlay's column split), parents first, then
    blocks it moved into them, then property changes.
  */
  const structural: Operation[] = [];
  for (const block of after) {
    if (before.has(block.id) || block.parentId === null) continue;
    structural.push({
      name: "addBlock",
      parentId: block.parentId,
      index: indexInParent(block),
      block: { ...block, childrenIds: [] },
    } as Operation);
  }
  for (const block of after) {
    const previous = before.get(block.id);
    if (previous === undefined || previous.parentId === block.parentId || block.parentId === null) continue;
    structural.push({ name: "moveBlock", blockId: block.id, newParentId: block.parentId, index: indexInParent(block) } as Operation);
  }
  const updates = after.flatMap((block): Operation[] => {
    const previous = before.get(block.id);
    if (previous === undefined || previous === block) return [];
    const changed = diffProperties(
      previous.properties as Record<string, unknown>,
      block.properties as Record<string, unknown>,
    );
    if (Object.keys(changed).length === 0) return [];
    return [{ name: "updateBlockProperties", blockId: block.id, properties: changed } as Operation];
  });
  return [...structural, ...updates];
}

/*
  The properties that changed, with a removed one set to undefined (how
  updateBlockProperties clears a property).
*/
function diffProperties(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const changed: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (previous[key] !== next[key]) changed[key] = next[key];
  }
  return changed;
}
