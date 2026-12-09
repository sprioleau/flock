import { ROOT_BLOCK_ID, type BlockId, type EmailDocument } from "@flock/email-sdk";
import type { EditorState } from "./editor-store";

/*
  Deleting a block, shared by the block toolbar's trash button and the
  canvas Delete and Backspace keys so both are the same single removeBlock
  op (one undoable step on the server history spine).

  Afterwards the selection moves the way Figma's does: the next sibling,
  else the previous one, else the parent. Removing a column's last child can
  cascade (the document drops empty columns and rows), so the parent may be
  gone too; the walk keeps climbing to the nearest surviving ancestor. A
  section's parent is the email itself, which the studio models as "nothing
  selected" (null).
*/

/*
  Where the selection should land, in preference order, read off the
  document BEFORE the removal.
*/
export function getReselectCandidates({
  doc,
  blockId,
}: {
  doc: EmailDocument;
  blockId: BlockId;
}): BlockId[] {
  const block = doc[blockId];
  if (block === undefined || block.parentId === null) {
    return [];
  }
  const siblingIds: readonly BlockId[] = doc[block.parentId]?.childrenIds ?? [];
  const index = siblingIds.indexOf(blockId);
  const candidates: BlockId[] = [];
  const nextSiblingId = index === -1 ? undefined : siblingIds[index + 1];
  const previousSiblingId = index <= 0 ? undefined : siblingIds[index - 1];
  if (nextSiblingId !== undefined) {
    candidates.push(nextSiblingId);
  }
  if (previousSiblingId !== undefined) {
    candidates.push(previousSiblingId);
  }
  let ancestorId: BlockId | null = block.parentId;
  while (ancestorId !== null && ancestorId !== ROOT_BLOCK_ID) {
    candidates.push(ancestorId);
    ancestorId = doc[ancestorId]?.parentId ?? null;
  }
  return candidates;
}

/*
  The first candidate that survived the removal, or null (the email).
*/
export function pickSurvivingSelection({
  candidates,
  doc,
}: {
  candidates: readonly BlockId[];
  doc: EmailDocument;
}): BlockId | null {
  return candidates.find((candidateId) => doc[candidateId] !== undefined) ?? null;
}

/*
  Remove a block through the store's ordinary dispatch and move the
  selection to its neighbor. Returns false when nothing was removed (the
  email root, an unknown id or a rejected op), so callers can leave the key
  event alone.
*/
export function deleteBlockAndReselect({
  state,
  blockId,
}: {
  state: Pick<EditorState, "doc" | "dispatch" | "selectBlock">;
  blockId: BlockId;
}): boolean {
  if (blockId === ROOT_BLOCK_ID || state.doc[blockId] === undefined) {
    return false;
  }
  const candidates = getReselectCandidates({ doc: state.doc, blockId });
  const result = state.dispatch({ name: "removeBlock", blockId });
  if (!result.isOk) {
    return false;
  }
  state.selectBlock(pickSurvivingSelection({ candidates, doc: result.doc }));
  return true;
}
