import type { Block, ImageBlock, Operation, TextBlock } from "@flock/email-sdk";
import { getBrandAssetUrlForDocuments, listBrandLogoCandidatesForDocuments, type BrandKit } from "@/lib/brand-kit";
import {
  getBandColorForInk,
  getTextColorForBand,
  pickLogoForBand,
  type LogoCandidate,
} from "@/lib/brand-logo-selection";
import { isLogoSlot } from "@/lib/brand-logo-blocks";
import { fillOperationImages } from "@/components/studio/chat/agent-image-fill";
import { isSampleImageSrc } from "@/components/studio/add-blocks/preview-image-fill";

/*
  The brand logo on drafts the MCP composer builds.

  WHY THIS EXISTS. The in-app agent fills a composed draft's logo slots from
  the brand kit (create-agent-drafts runs `fillOperationImages` over the
  composed ops with a pool whose logo comes from `getBrandAssetUrlForDocuments`).
  `create_email_drafts` composes with the same `buildComposedDrafts` but never
  ran that step, so every header kept the template's grey 280 x 80 placeholder.

  This module runs the SAME two primitives the in-app path uses (the pool
  builder and `fillOperationImages`), so a kit's logo resolves identically in
  both places, then handles the case the in-app path leaves alone: a brand
  with no usable logo. A grey "280 x 80" box in a sent email is worse than
  nothing, so the empty logo slot becomes the brand name as styled text.
*/

const FALLBACK_FONT_SIZE = "26px";

/*
  The kit's logo as it may enter a document, or null. Same read as the
  in-app `useBrandLogo`: the saved logo, else a public https scan address.
  Inline `data:` logos (an SVG found in the page) are not usable until
  rehosted into storage, so they read as null here.
*/
export function resolveBrandLogoUrl(brandKit: BrandKit | null): string | null {
  if (brandKit === null) {
    return null;
  }
  return getBrandAssetUrlForDocuments({ brandKit, kind: "logo" });
}

function isPlaceholderLogo(block: Block): block is ImageBlock {
  return block.type === "image" && isLogoSlot(block) && isSampleImageSrc(block.properties.src);
}

function readBrandName({ block, brandKit }: { block: ImageBlock; brandKit: BrandKit | null }): string {
  const fromKit = brandKit?.name.trim() ?? "";
  if (fromKit.length > 0) {
    return fromKit;
  }
  return (block.properties.alt ?? "").replace(/\s*logo\s*$/i, "").trim();
}

function allocateTextId({ imageId, takenIds }: { imageId: string; takenIds: Set<string> }): TextBlock["id"] {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let suffix = imageId.slice(-4);
  for (let attempt = 0; takenIds.has(`txt_${suffix}`); attempt += 1) {
    suffix = suffix.slice(1) + alphabet[attempt % alphabet.length];
  }
  takenIds.add(`txt_${suffix}`);
  return `txt_${suffix}` as TextBlock["id"];
}

function buildBrandNameBlock({
  block,
  brandName,
  id,
  textColor,
}: {
  block: ImageBlock;
  brandName: string;
  id: TextBlock["id"];
  /*
    Set when the band the name sits on is not the page's default light one.
  */
  textColor?: string;
}): TextBlock {
  return {
    id,
    type: "text",
    parentId: block.parentId,
    childrenIds: [],
    properties: {
      text: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: brandName,
                marks: [
                  { type: "bold" },
                  {
                    type: "textStyle",
                    attrs: { fontSize: FALLBACK_FONT_SIZE, ...(textColor === undefined ? {} : { color: textColor }) },
                  },
                ],
              },
            ],
          },
        ],
      },
      textAlign: block.properties.align ?? "left",
    },
  };
}

const DEFAULT_CONTENT_BACKGROUND = "#ffffff";

/*
  The color of the band a block sits on, or null when it cannot be known
  (a photo background, or a tinted surface role whose color the theme
  decides later). Nearest ancestor with a background color wins; none means
  the page's content background.
*/
function readBandColor({
  block,
  blocksById,
  contentBackgroundColor,
}: {
  block: Block;
  blocksById: ReadonlyMap<string, Block>;
  contentBackgroundColor: string;
}): string | null {
  let current: Block | undefined = block;
  while (current !== undefined) {
    if (current.type === "column" || current.type === "row") {
      const color = current.properties.backgroundColor;
      if (color !== undefined) {
        return color;
      }
    }
    if (current.type === "section") {
      const { innerBackgroundColor, backgroundImageUrl, surface } = current.properties;
      if (innerBackgroundColor !== undefined) {
        return innerBackgroundColor;
      }
      if (backgroundImageUrl !== undefined || surface === "band") {
        return null;
      }
      return surface === "inverse" ? "#111111" : contentBackgroundColor;
    }
    current = current.parentId === null ? undefined : blocksById.get(current.parentId);
  }
  return contentBackgroundColor;
}

/*
  A section whose only content is the logo can take a band color that makes
  the logo read; one with other text on it cannot (that text would need to
  flip colors too).
*/
function isLogoOnlySection({ section, children }: { section: Block; children: readonly Block[] }): boolean {
  if (section.type !== "section") {
    return false;
  }
  return children.every(
    (child) =>
      child.type === "row" ||
      child.type === "column" ||
      child.type === "spacer" ||
      (child.type === "image" && isLogoSlot(child)),
  );
}

/*
  Settle the logo slots of ops whose images were already filled from the pool.

  - A logo slot that now holds the kit's logo is marked role "logo" so brand
    propagation keeps it current.
  - A logo that would nearly disappear on its band (a cream logo made for a
    dark site header, on a white email header) is swapped for the kit's
    variant that reads. With no such variant, a logo-only band takes a color
    the logo reads on; any other band shows the brand name as text in a
    readable color instead of a vanishing logo.
  - A logo slot still holding a placeholder becomes the brand name as bold
    text, when a name is known.
  Logos a caller already set (a real src) are never touched.
*/
export function settleLogoSlots({
  ops,
  brandKit,
  logoUrl,
  contentBackgroundColor = DEFAULT_CONTENT_BACKGROUND,
}: {
  ops: Operation[];
  brandKit: BrandKit | null;
  logoUrl: string | null;
  /*
    The theme's content background, which a section with no color of its own
    sits on.
  */
  contentBackgroundColor?: string;
}): Operation[] {
  const candidates: LogoCandidate[] =
    brandKit === null ? [] : listBrandLogoCandidatesForDocuments({ brandKit });
  const kitUrls = new Set([...(logoUrl === null ? [] : [logoUrl]), ...candidates.map((candidate) => candidate.url)]);
  /*
    The pool's logo always leads: it is what the fill wrote into the slots.
  */
  const orderedCandidates: LogoCandidate[] =
    logoUrl === null
      ? candidates
      : [candidates.find((candidate) => candidate.url === logoUrl) ?? { url: logoUrl }, ...candidates.filter((candidate) => candidate.url !== logoUrl)];

  return ops.map((op): Operation => {
    if (op.name !== "addSection" || op.children === undefined) {
      return op;
    }
    const children = op.children;
    const takenIds = new Set<string>(children.map((block) => block.id));
    const blocksById = new Map<string, Block>([[op.section.id, op.section], ...children.map((block): [string, Block] => [block.id, block])]);
    /*
      A text block has its own id prefix, so the swapped block gets a fresh id
      and its parent's childrenIds is re-pointed at it.
    */
    const swappedIds = new Map<string, TextBlock["id"]>();
    let sectionBackground: string | null = null;
    const swapped = children.map((block): Block => {
      if (block.type === "image" && isLogoSlot(block) && kitUrls.has(block.properties.src)) {
        const bandColor = readBandColor({ block, blocksById, contentBackgroundColor });
        const choice =
          bandColor === null ? null : pickLogoForBand({ candidates: orderedCandidates, bandColor });
        if (choice === null || choice.kind === "logo") {
          const src = choice === null ? block.properties.src : choice.candidate.url;
          return block.properties.role === "logo" && src === block.properties.src
            ? block
            : { ...block, properties: { ...block.properties, src, role: "logo" } };
        }
        if (choice.ink !== null && bandColor !== null) {
          if (isLogoOnlySection({ section: op.section, children })) {
            sectionBackground = getBandColorForInk(choice.ink);
            return block.properties.role === "logo"
              ? block
              : { ...block, properties: { ...block.properties, role: "logo" } };
          }
          const brandName = readBrandName({ block, brandKit });
          if (brandName.length > 0) {
            const id = allocateTextId({ imageId: block.id, takenIds });
            swappedIds.set(block.id, id);
            return buildBrandNameBlock({ block, brandName, id, textColor: getTextColorForBand(bandColor) });
          }
        }
        return block;
      }
      if (isPlaceholderLogo(block)) {
        const brandName = readBrandName({ block, brandKit });
        if (brandName.length > 0) {
          const id = allocateTextId({ imageId: block.id, takenIds });
          swappedIds.set(block.id, id);
          const bandColor = readBandColor({ block, blocksById, contentBackgroundColor });
          const isDefaultBand = bandColor === null || bandColor.toLowerCase() === DEFAULT_CONTENT_BACKGROUND;
          return buildBrandNameBlock({
            block,
            brandName,
            id,
            ...(isDefaultBand || bandColor === null ? {} : { textColor: getTextColorForBand(bandColor) }),
          });
        }
      }
      return block;
    });
    const withBand: Operation =
      sectionBackground === null
        ? op
        : { ...op, section: { ...op.section, properties: { ...op.section.properties, innerBackgroundColor: sectionBackground } } };
    if (swappedIds.size === 0) {
      return { ...withBand, children: swapped } as Operation;
    }
    return {
      ...withBand,
      section: {
        ...(withBand as typeof op).section,
        childrenIds: (withBand as typeof op).section.childrenIds.map((childId) => swappedIds.get(childId) ?? childId),
      },
      children: swapped.map((block): Block =>
        "childrenIds" in block && block.childrenIds.some((childId) => swappedIds.has(childId))
          ? ({
              ...block,
              childrenIds: block.childrenIds.map((childId) => swappedIds.get(childId) ?? childId),
            } as Block)
          : block,
      ),
    };
  });
}

/*
  Logo-only fill: the pool carries just the kit's logo, so photo slots are
  left alone. `fillBrandImagesInOps` (brand-images.ts) is the full pass
  create_email_drafts runs.
*/
export function fillBrandLogoInOps({
  ops,
  brandKit,
  contentBackgroundColor,
}: {
  ops: Operation[];
  brandKit: BrandKit | null;
  contentBackgroundColor?: string;
}): Operation[] {
  const logoUrl = resolveBrandLogoUrl(brandKit);
  const filled = fillOperationImages({ ops, pool: { photos: [], logo: logoUrl } }).ops;
  return settleLogoSlots({
    ops: filled,
    brandKit,
    logoUrl,
    ...(contentBackgroundColor === undefined ? {} : { contentBackgroundColor }),
  });
}
