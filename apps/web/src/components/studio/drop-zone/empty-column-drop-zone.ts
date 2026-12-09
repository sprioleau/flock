import type { BlockId, EmailDocument } from "@flock/email-sdk";
import { getBlockDisplayLabel } from "@/lib/block-display-label";
import { PALETTE_GROUPS, type PaletteItem } from "../add-blocks/palette-items";
import { isEmptyColumnInsertTarget } from "../dnd/drop-target";
import type { DragSource, DropTarget } from "../dnd/drag-drop-store";

/*
  Pure logic behind an empty column's drop zone: what its block picker
  offers, and what the zone says while a drag hovers it.
*/

/*
  The resting label under the zone's plus button.
*/
export const EMPTY_COLUMN_ADD_LABEL = "Add a block";

/*
  The accessible name of the zone's plus button.
*/
export const EMPTY_COLUMN_ADD_BUTTON_LABEL = "Add a block to this column";

/*
  The picker's choices: the Blocks tab's CONTENT leaves, same order, icons
  and labels (the palette catalog is the single source). Layout items are
  rows, which a column can never hold.
*/
export const EMPTY_COLUMN_PICKER_ITEMS: readonly PaletteItem[] = PALETTE_GROUPS.flatMap((group) =>
  group.items.filter((item) => item.kind === "leaf"),
);

/*
  The zone's label while a compatible drag would land in THIS slot, or null
  when it would not (no drag, a different slot or frame, or a drag the slot
  cannot accept, which never resolves into a column in the first place).
*/
export function getEmptyColumnDropLabel(args: {
  columnId: BlockId;
  /*
    The document of the frame the zone renders in.
  */
  documentId: string | null;
  doc: EmailDocument;
  dragSource: DragSource | null;
  dropTarget: DropTarget | null;
}): string | null {
  const { columnId, documentId, doc, dragSource, dropTarget } = args;
  if (
    dragSource === null ||
    dropTarget === null ||
    dropTarget.kind !== "insert" ||
    dropTarget.parentId !== columnId ||
    dropTarget.documentId !== documentId ||
    !isEmptyColumnInsertTarget({ doc, dropTarget })
  ) {
    return null;
  }
  if (dragSource.kind === "palette") {
    return `Drop to add ${dragSource.item.label}`;
  }
  const dragged = doc[dragSource.blockId];
  return dragged === undefined ? null : `Drop to move ${getBlockDisplayLabel({ block: dragged })}`;
}

/*
  The send and export warning for a draft with empty slots, or null when it
  has none. Export strips them, so this warns rather than blocks.
*/
export function describeEmptyColumnSlots(count: number): string | null {
  if (count <= 0) {
    return null;
  }
  return count === 1
    ? "This draft has 1 empty column slot. It will be left out of the email."
    : `This draft has ${count} empty column slots. They will be left out of the email.`;
}
