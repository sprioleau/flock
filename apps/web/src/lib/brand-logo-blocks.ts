/*
  Logo blocks and the brand kit's logo (brand-kit-v2 §5).

  A logo block is an image block carrying `role: "logo"` — a semantic marker,
  not a visual property. It pays off during brand propagation
  (`applyBrandToDocuments` re-sources every role-marked image to the kit's
  logo) and in the selected block's property panel, which offers the logo in
  place. If the kit has no logo the block keeps its placeholder, and the panel
  says why.

  TWO RULES INHERITED, NOT REINVENTED:

  1. The logo a document may use comes from `getBrandAssetUrlForDocuments`
     (lib/brand-kit.ts): the kit's logo as soon as the scan saved it, with no
     confirm click. Callers pass its output for the write path; this module
     never turns `brandKit.logoUrl` into a document update.
  2. The "does this block need updating" test is byte-identical to the server's
     in `applyBrandToDocuments`: src OR alt differing is what counts. Two
     different answers to that question would make "Apply to all" and a brand
     propagation disagree about the same document.

  Pure (no React, no DOM): apps/web/vitest.config.ts pins `environment: "node"`,
  so state selection and update-building are unit-tested here and
  BrandLogoPromptRow.tsx stays a renderer. Same split as brand-kit-social-fill.
*/

import type { BlockId, EmailDocument, ImageBlock } from "@flock/email-sdk";

/*
  The brand logo as a document write — src plus the alt to match.
*/
export interface BrandLogoSource {
  src: string;
  alt: string;
}

/*
  What the logo block's panel should be offering.
*/
export type LogoBlockPromptState =
  /*
    No saved kit for this canvas — the logo has nowhere to come from yet.
  */
  | { kind: "no-kit" }
  /*
    A kit exists but has no logo documents can use: the scan found none, or
    the one it found is an inline SVG still being copied into storage.
  */
  | { kind: "no-logo" }
  /*
    The kit has a logo. `isBlockUsingLogo` is this block; `staleBlockCount`
    is how many logo blocks in the whole draft (this one included) are not
    using it yet — the number behind "apply to all".
  */
  | { kind: "ready"; isBlockUsingLogo: boolean; staleBlockCount: number };

/*
  Decide what the panel offers.
*/
export function getLogoBlockPromptState({
  hasSavedKit,
  brandLogo,
  doc,
  blockId,
}: {
  hasSavedKit: boolean;
  /*
    The kit's logo from getBrandAssetUrlForDocuments, or null.
  */
  brandLogo: BrandLogoSource | null;
  doc: EmailDocument;
  blockId: BlockId;
}): LogoBlockPromptState {
  if (!hasSavedKit) {
    return { kind: "no-kit" };
  }
  if (brandLogo === null) {
    return { kind: "no-logo" };
  }
  const staleBlockIds = buildLogoBlockUpdates({ doc, logo: brandLogo }).map(
    (update) => update.blockId,
  );
  return {
    kind: "ready",
    isBlockUsingLogo: !staleBlockIds.includes(blockId),
    staleBlockCount: staleBlockIds.length,
  };
}

/*
  Is this image the email's logo? Marked role "logo", or alt-texted
  "<Brand> logo" the way every header template, the section gallery, the
  agent and the starter email write it without the marker. The ONE rule:
  brand propagation (applyBrandToDocuments), the logo panel, Clear content
  and the agent image fill all ask it, so they never disagree about which
  image is the logo. Before propagation used it, a brand update left every
  unmarked header logo on the old brand.
*/
export function isLogoSlot(image: ImageBlock): boolean {
  return image.properties.role === "logo" || /\blogo$/i.test((image.properties.alt ?? "").trim());
}

/*
  One block to re-source, as a property merge-patch. `role: "logo"` rides
  along so an unmarked logo is recognised by its marker from then on, even
  after someone edits its alt text.
*/
export interface LogoBlockUpdate {
  blockId: BlockId;
  properties: { src: string; alt: string; role: "logo" };
}

/*
  Every logo image block (isLogoSlot) in the document.
*/
export function collectLogoBlockIds(doc: EmailDocument): BlockId[] {
  return Object.values(doc)
    .filter((block) => block.type === "image" && isLogoSlot(block))
    .map((block) => block.id);
}

/*
  The updates that put the brand logo into logo blocks — every one of them
  by default, or a named subset (the selected block alone). Blocks already
  carrying the exact src AND alt are omitted, so "Apply to all logo blocks"
  never appends a no-op batch to the undo stack.
*/
export function buildLogoBlockUpdates({
  doc,
  logo,
  blockIds,
}: {
  doc: EmailDocument;
  logo: BrandLogoSource;
  /*
    Restrict to these blocks; omit for every logo block in the document.
  */
  blockIds?: BlockId[];
}): LogoBlockUpdate[] {
  const allowed = blockIds === undefined ? null : new Set(blockIds);
  return collectLogoBlockIds(doc).flatMap((blockId) => {
    if (allowed !== null && !allowed.has(blockId)) {
      return [];
    }
    const block = doc[blockId];
    if (block === undefined || block.type !== "image") {
      return [];
    }
    const isCurrent =
      block.properties.src === logo.src &&
      block.properties.alt === logo.alt &&
      block.properties.role === "logo";
    return isCurrent
      ? []
      : [{ blockId, properties: { src: logo.src, alt: logo.alt, role: "logo" as const } }];
  });
}

/*
  What the "apply to all" button says, with the count in it. The number is the
  point: an unlabelled "Apply to all" on a draft with one logo block reads as a
  bulk action the user cannot see the scope of.
*/
export function describeLogoApplyScope(staleBlockCount: number): string {
  return staleBlockCount === 1
    ? "Use brand logo here"
    : `Use brand logo in all ${staleBlockCount} logo blocks`;
}
