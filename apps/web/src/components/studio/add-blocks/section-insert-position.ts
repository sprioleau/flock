import {
  getSectionTemplate,
  ROOT_BLOCK_ID,
  type Block,
  type BlockId,
  type EmailDocument,
  type ScaffoldSectionPosition,
} from "@flock/email-sdk";

/*
  Where a section-gallery template lands, single-sourced for BOTH the click
  path (click-to-add-placement) and the hover ghost on the canvas, so the
  preview always shows the section exactly where a click would put it.

  Rules:
  1. A block is selected → after the top-level section that contains it.
  2. Nothing selected → the last content section, just ABOVE the email's
     footer (the trailing run of footer sections), or at the very end when
     the email has no footer.
  3. A footer template with nothing selected goes at the very end: it IS a
     footer, so it belongs below the existing one, not above it.

  Sections carry no template id or role once inserted, so a footer is
  recognised by what makes it a footer: an unsubscribe link or merge tag
  somewhere in its subtree (every catalog footer and every generated draft's
  footer carries one).
*/
export interface SectionInsertPosition {
  /*
    The index among the root's children the new section will occupy.
  */
  index: number;
  /*
    The same place in scaffoldSection's vocabulary.
  */
  position: ScaffoldSectionPosition;
}

const UNSUBSCRIBE_PATTERN = /unsub/i;

function collectSubtree(doc: EmailDocument, blockId: BlockId): Block[] {
  const block = doc[blockId];
  if (block === undefined) {
    return [];
  }
  const childIds = block.childrenIds as readonly BlockId[];
  return [block, ...childIds.flatMap((childId) => collectSubtree(doc, childId))];
}

/*
  True when the top-level section carries an unsubscribe link or merge tag.
*/
export function isFooterSection(doc: EmailDocument, sectionId: BlockId): boolean {
  const section = doc[sectionId];
  if (section === undefined || section.type !== "section") {
    return false;
  }
  return collectSubtree(doc, sectionId).some((block) =>
    UNSUBSCRIBE_PATTERN.test(JSON.stringify(block.properties)),
  );
}

/*
  The root index of the first section in the email's trailing run of footer
  sections, or null when the last section is not a footer.
*/
export function findFooterStartIndex(doc: EmailDocument): number | null {
  const root = doc[ROOT_BLOCK_ID];
  if (root === undefined) {
    return null;
  }
  const sectionIds = root.childrenIds as readonly BlockId[];
  let footerStartIndex: number | null = null;
  for (let index = sectionIds.length - 1; index >= 0; index -= 1) {
    const sectionId = sectionIds[index];
    if (sectionId === undefined || !isFooterSection(doc, sectionId)) {
      break;
    }
    footerStartIndex = index;
  }
  return footerStartIndex;
}

function findTopLevelSectionId(doc: EmailDocument, blockId: BlockId): BlockId | null {
  for (let id: BlockId | null = blockId; id !== null; ) {
    const block: Block | undefined = doc[id];
    if (block === undefined) {
      return null;
    }
    if (block.type === "section") {
      return block.id;
    }
    id = block.parentId;
  }
  return null;
}

export function resolveSectionInsertPosition(args: {
  doc: EmailDocument;
  selectedBlockId: BlockId | null;
  templateId: string;
}): SectionInsertPosition {
  const { doc, selectedBlockId, templateId } = args;
  const sectionIds = (doc[ROOT_BLOCK_ID]?.childrenIds ?? []) as readonly BlockId[];
  const anchorSectionId =
    selectedBlockId === null ? null : findTopLevelSectionId(doc, selectedBlockId);
  const anchorIndex = anchorSectionId === null ? -1 : sectionIds.indexOf(anchorSectionId);
  if (anchorSectionId !== null && anchorIndex !== -1) {
    return { index: anchorIndex + 1, position: { afterSectionId: anchorSectionId } };
  }
  const isFooterTemplate = getSectionTemplate(templateId)?.category === "footer";
  const footerStartIndex = isFooterTemplate ? null : findFooterStartIndex(doc);
  const footerStartId = footerStartIndex === null ? undefined : sectionIds[footerStartIndex];
  if (footerStartIndex === null || footerStartId === undefined) {
    return { index: sectionIds.length, position: "bottom" };
  }
  return { index: footerStartIndex, position: { beforeSectionId: footerStartId } };
}
