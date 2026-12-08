import { ROOT_BLOCK_ID, type BlockId, type EmailDocument } from "@flock/email-sdk";

/*
  Pure tree walking for Figma-style keyboard navigation of the block tree.
  Every helper takes the document and a block id and answers with another
  block id, or null when there is nowhere to go. Siblings never wrap: the
  last child has no next sibling and the first has no previous one.
*/

export interface BlockTreeArgs {
  doc: EmailDocument;
  blockId: BlockId;
}

/*
  The block's first child, or null for a leaf, an empty container or an
  unknown id.
*/
export function getFirstChild({ doc, blockId }: BlockTreeArgs): BlockId | null {
  return doc[blockId]?.childrenIds[0] ?? null;
}

/*
  The block's parent id. A section answers ROOT_BLOCK_ID (the email itself);
  the root and unknown ids answer null.
*/
export function getParent({ doc, blockId }: BlockTreeArgs): BlockId | null {
  return doc[blockId]?.parentId ?? null;
}

function getSiblingAt({ doc, blockId, offset }: BlockTreeArgs & { offset: 1 | -1 }): BlockId | null {
  const parentId = getParent({ doc, blockId });
  if (parentId === null) {
    return null;
  }
  const siblingIds: readonly BlockId[] = doc[parentId]?.childrenIds ?? [];
  const index = siblingIds.indexOf(blockId);
  if (index === -1) {
    return null;
  }
  return siblingIds[index + offset] ?? null;
}

/*
  The next block under the same parent (no wrap).
*/
export function getNextSibling({ doc, blockId }: BlockTreeArgs): BlockId | null {
  return getSiblingAt({ doc, blockId, offset: 1 });
}

/*
  The previous block under the same parent (no wrap).
*/
export function getPreviousSibling({ doc, blockId }: BlockTreeArgs): BlockId | null {
  return getSiblingAt({ doc, blockId, offset: -1 });
}

export type BlockTreeNavigationAction = "child" | "parent" | "next" | "previous";

/*
  What a navigation key should do, given the current selection:
  - select: move the selection (blockId null means the email itself, which
    is how the studio models "nothing selected": the panel shows the
    email's global styles).
  - edit: open the inline editor on the selected leaf.
  - none: nothing to do (a boundary, or an empty container).
*/
export type BlockTreeNavigationResult =
  | { kind: "select"; blockId: BlockId | null }
  | { kind: "edit"; blockId: BlockId }
  | { kind: "none" };

/*
  Leaf types with an in-place editor (text: rich text, button: label).
*/
const INLINE_EDITABLE_TYPES = new Set(["text", "button"]);

/*
  The navigation rules, in one place:
  - child (Enter): with nothing selected, the email's first section. On a
    container, its first child. On a leaf (no children), Enter keeps the
    leaf's own edit gesture: text and button open their inline editor, the
    same thing a second click does. Other leaves do nothing.
  - parent (Shift+Enter): one level up. From a section that is the email
    itself (selection cleared). Nothing selected stays put.
  - next / previous (Down or Right / Up or Left): the neighbour under the
    same parent, stopping at either end.
*/
export function resolveBlockTreeNavigation({
  doc,
  selectedBlockId,
  action,
}: {
  doc: EmailDocument;
  selectedBlockId: BlockId | null;
  action: BlockTreeNavigationAction;
}): BlockTreeNavigationResult {
  const selectedBlock = selectedBlockId === null ? undefined : doc[selectedBlockId];
  if (selectedBlockId === null || selectedBlock === undefined) {
    if (action !== "child") {
      return { kind: "none" };
    }
    const firstSectionId = getFirstChild({ doc, blockId: ROOT_BLOCK_ID });
    return firstSectionId === null ? { kind: "none" } : { kind: "select", blockId: firstSectionId };
  }

  if (action === "child") {
    const firstChildId = getFirstChild({ doc, blockId: selectedBlockId });
    if (firstChildId !== null) {
      return { kind: "select", blockId: firstChildId };
    }
    return INLINE_EDITABLE_TYPES.has(selectedBlock.type)
      ? { kind: "edit", blockId: selectedBlockId }
      : { kind: "none" };
  }

  if (action === "parent") {
    const parentId = getParent({ doc, blockId: selectedBlockId });
    if (parentId === null) {
      return { kind: "none" };
    }
    return { kind: "select", blockId: parentId === ROOT_BLOCK_ID ? null : parentId };
  }

  const siblingId =
    action === "next"
      ? getNextSibling({ doc, blockId: selectedBlockId })
      : getPreviousSibling({ doc, blockId: selectedBlockId });
  return siblingId === null ? { kind: "none" } : { kind: "select", blockId: siblingId };
}
