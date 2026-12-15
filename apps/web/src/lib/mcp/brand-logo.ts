import type { Block, ImageBlock, Operation, TextBlock } from "@flock/email-sdk";
import { getBrandAssetUrlForDocuments, type BrandKit } from "@/lib/brand-kit";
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
}: {
  block: ImageBlock;
  brandName: string;
  id: TextBlock["id"];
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
                marks: [{ type: "bold" }, { type: "textStyle", attrs: { fontSize: FALLBACK_FONT_SIZE } }],
              },
            ],
          },
        ],
      },
      textAlign: block.properties.align ?? "left",
    },
  };
}

/*
  Settle the logo slots of ops whose images were already filled from the pool.

  - A logo slot that now holds the kit's logo is marked role "logo" so brand
    propagation keeps it current.
  - A logo slot still holding a placeholder becomes the brand name as bold
    text, when a name is known.
  Logos a caller already set (a real src) are never touched.
*/
export function settleLogoSlots({
  ops,
  brandKit,
  logoUrl,
}: {
  ops: Operation[];
  brandKit: BrandKit | null;
  logoUrl: string | null;
}): Operation[] {
  return ops.map((op): Operation => {
    if (op.name !== "addSection" || op.children === undefined) {
      return op;
    }
    const takenIds = new Set<string>(op.children.map((block) => block.id));
    /*
      A text block has its own id prefix, so the swapped block gets a fresh id
      and its parent's childrenIds is re-pointed at it.
    */
    const swappedIds = new Map<string, TextBlock["id"]>();
    const swapped = op.children.map((block): Block => {
      if (block.type === "image" && isLogoSlot(block) && logoUrl !== null && block.properties.src === logoUrl) {
        return block.properties.role === "logo"
          ? block
          : { ...block, properties: { ...block.properties, role: "logo" } };
      }
      if (isPlaceholderLogo(block)) {
        const brandName = readBrandName({ block, brandKit });
        if (brandName.length > 0) {
          const id = allocateTextId({ imageId: block.id, takenIds });
          swappedIds.set(block.id, id);
          return buildBrandNameBlock({ block, brandName, id });
        }
      }
      return block;
    });
    if (swappedIds.size === 0) {
      return { ...op, children: swapped };
    }
    return {
      ...op,
      section: {
        ...op.section,
        childrenIds: op.section.childrenIds.map((childId) => swappedIds.get(childId) ?? childId),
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
}: {
  ops: Operation[];
  brandKit: BrandKit | null;
}): Operation[] {
  const logoUrl = resolveBrandLogoUrl(brandKit);
  const filled = fillOperationImages({ ops, pool: { photos: [], logo: logoUrl } }).ops;
  return settleLogoSlots({ ops: filled, brandKit, logoUrl });
}
