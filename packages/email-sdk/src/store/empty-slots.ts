import type { Block } from "../schema/blocks";
import { ROOT_BLOCK_ID, type BlockId } from "../schema/ids";
import type { EmailDocument } from "./document";

/*
  Empty column slots.

  A column with no children is a drop zone: the editor shows it as a place to
  drop content, and live removals leave one behind when a column's last block
  is deleted beside sibling columns (removeBlock's
  `shouldKeepEmptyColumnSlots`). A drop zone is an editing affordance, never
  email content, so every export renderer strips them first.
*/

/*
  A column with no children that still draws something (a fill, a
  gradient, a background image, a border, a label or a set height) is a box
  in the design, not a drop zone, and is kept.
*/
function isDrawnBox(properties: Record<string, unknown>): boolean {
  return (
    properties.backgroundColor !== undefined ||
    properties.backgroundGradient !== undefined ||
    properties.backgroundImageUrl !== undefined ||
    properties.badge !== undefined ||
    (typeof properties.borderSize === "number" && properties.borderSize > 0) ||
    (typeof properties.minHeight === "number" && properties.minHeight > 0)
  );
}

function isEmptyColumn(block: Block | undefined): boolean {
  return (
    block !== undefined &&
    block.type === "column" &&
    block.childrenIds.length === 0 &&
    !isDrawnBox(block.properties as Record<string, unknown>)
  );
}

/*
  Every empty column's id, in document order (depth-first from the root,
  following each container's childrenIds).
*/
export function findEmptyColumnIds(document: EmailDocument): BlockId[] {
  const emptyColumnIds: BlockId[] = [];
  const visited = new Set<BlockId>();
  function visit(blockId: BlockId) {
    if (visited.has(blockId)) {
      return; /* defensive: a cyclic document must not hang a renderer */
    }
    visited.add(blockId);
    const block = document[blockId];
    if (block === undefined) {
      return;
    }
    if (isEmptyColumn(block)) {
      emptyColumnIds.push(blockId);
      return;
    }
    for (const childId of block.childrenIds as BlockId[]) {
      visit(childId);
    }
  }
  visit(ROOT_BLOCK_ID);
  return emptyColumnIds;
}

/*
  Rescale explicit widths proportionally so they sum to exactly 100: two
  decimals each, the first column absorbing the rounding remainder (the
  computeEqualColumnWidths convention).
*/
function rescaleWidths(widths: number[]): number[] {
  const total = widths.reduce((sum, width) => sum + width, 0);
  const scaled = widths.map((width) => Math.round((width / total) * 10000) / 100);
  const rest = scaled.slice(1).reduce((sum, width) => sum + width, 0);
  return [Math.round((100 - rest) * 100) / 100, ...scaled.slice(1)];
}

/*
  A copy of the document with every empty column removed. A row left with no
  columns is removed too. In a row that lost a column, the survivors' widths
  are rescaled proportionally to sum to 100 when every survivor has an
  explicit width, and dropped otherwise (no widths = equal split). Rows that
  lost nothing are left exactly as they were. Pure: the input is never
  mutated, and a document with no empty columns comes back unchanged (the
  same object).
*/
export function stripEmptyColumnSlots(document: EmailDocument): EmailDocument {
  const emptyColumnIds = findEmptyColumnIds(document);
  if (emptyColumnIds.length === 0) {
    return document;
  }
  const nextDocument: EmailDocument = { ...document };
  const affectedRowIds = new Set<BlockId>();
  for (const columnId of emptyColumnIds) {
    const column = document[columnId]!;
    delete nextDocument[columnId];
    if (column.parentId !== null && column.parentId !== undefined) {
      affectedRowIds.add(column.parentId as BlockId);
    }
  }

  for (const rowId of affectedRowIds) {
    const row = nextDocument[rowId];
    if (row === undefined || row.type !== "row") {
      continue;
    }
    const survivingIds = (row.childrenIds as BlockId[]).filter(
      (childId) => nextDocument[childId] !== undefined,
    );
    if (survivingIds.length === 0) {
      delete nextDocument[rowId];
      const parentId = row.parentId as BlockId | null;
      const parent = parentId === null ? undefined : nextDocument[parentId];
      if (parentId !== null && parent !== undefined) {
        nextDocument[parentId] = {
          ...parent,
          childrenIds: (parent.childrenIds as BlockId[]).filter((childId) => childId !== rowId),
        } as Block;
      }
      continue;
    }
    nextDocument[rowId] = { ...row, childrenIds: survivingIds } as Block;

    const widths = survivingIds.map(
      (columnId) =>
        (nextDocument[columnId]!.properties as { widthPercent?: number }).widthPercent,
    );
    const hasAllWidths = widths.every((width) => width !== undefined);
    const rescaled = hasAllWidths ? rescaleWidths(widths as number[]) : undefined;
    for (const [index, columnId] of survivingIds.entries()) {
      const column = nextDocument[columnId]!;
      const properties = { ...(column.properties as Record<string, unknown>) };
      if (rescaled === undefined) {
        delete properties.widthPercent;
      } else {
        properties.widthPercent = rescaled[index];
      }
      nextDocument[columnId] = { ...column, properties } as Block;
    }
  }
  return nextDocument;
}
