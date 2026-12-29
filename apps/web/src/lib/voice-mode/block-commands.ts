import {
  generateBlockId,
  LEAF_BLOCK_TYPES,
  type BlockId,
  type BlockType,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import { buildDuplicateBlockOperation } from "@/lib/duplicate-block";

/*
  The one operation behind each spoken block command ("duplicate this",
  "move it up", "make this two columns"), built the same way the block
  toolbar builds its own so a spoken edit and a clicked one are the same
  single undo step. Delete is not here: it goes through
  lib/block-deletion.ts, shared with the Delete key, because it also moves
  the selection.

  A command that cannot be done without judgement comes back as
  "needs-agent" and voice mode hands the words to the agent instead.
*/

export type BlockCommandId = "duplicateTarget" | "moveUp" | "moveDown" | "twoColumns";

export type BlockCommandPlan =
  | { kind: "op"; op: Operation }
  | { kind: "nothing"; reason: string }
  | { kind: "needs-agent" };

const LEAF_TYPES: ReadonlySet<string> = new Set(LEAF_BLOCK_TYPES);

function freshIds({ doc, types }: { doc: EmailDocument; types: readonly BlockType[] }): BlockId[] {
  const used = new Set<string>(Object.keys(doc));
  return types.map((type) => {
    let id: string = generateBlockId(type);
    while (used.has(id)) {
      id = generateBlockId(type);
    }
    used.add(id);
    return id as BlockId;
  });
}

function planMove({
  doc,
  blockId,
  offset,
}: {
  doc: EmailDocument;
  blockId: BlockId;
  offset: -1 | 1;
}): BlockCommandPlan {
  const block = doc[blockId];
  const parent = block?.parentId == null ? undefined : doc[block.parentId];
  if (block === undefined || parent === undefined) {
    return { kind: "nothing", reason: "That can't move" };
  }
  const orderedChildIds = [...parent.childrenIds];
  const index = orderedChildIds.indexOf(blockId);
  const swapIndex = index + offset;
  if (index === -1 || swapIndex < 0 || swapIndex >= orderedChildIds.length) {
    return {
      kind: "nothing",
      reason: offset === -1 ? "It's already at the top" : "It's already at the bottom",
    };
  }
  [orderedChildIds[index], orderedChildIds[swapIndex]] = [orderedChildIds[swapIndex]!, orderedChildIds[index]!];
  return {
    kind: "op",
    op: {
      name: "reorderChildren",
      parentId: parent.id,
      orderedChildIds,
    } as Operation,
  };
}

/*
  "Make this two columns": the block gets a copy of itself beside it, in a
  new row of two equal columns (or a new column, when it already sits in
  one). The copy gives the person something to replace, and it is one undo.
  A section or a row needs judgement about what goes where, so it is the
  agent's.
*/
function planTwoColumns({ doc, blockId }: { doc: EmailDocument; blockId: BlockId }): BlockCommandPlan {
  const block = doc[blockId];
  const parent = block?.parentId == null ? undefined : doc[block.parentId];
  if (block === undefined || parent === undefined || !LEAF_TYPES.has(block.type)) {
    return { kind: "needs-agent" };
  }
  if (parent.type === "column") {
    const row = parent.parentId == null ? undefined : doc[parent.parentId];
    if (row !== undefined && row.childrenIds.length >= 2) {
      return { kind: "nothing", reason: "It's already in columns" };
    }
  }
  const [copyId] = freshIds({ doc, types: [block.type] });
  const copy = {
    ...structuredClone(block),
    id: copyId!,
    parentId: block.parentId,
  };
  if (parent.type === "section") {
    const [newColumnId, newRowId, newTargetColumnId] = freshIds({
      doc,
      types: ["column", "row", "column"],
    });
    return {
      kind: "op",
      op: {
        name: "placeBlockBeside",
        targetBlockId: blockId,
        side: "right",
        content: { kind: "new-block", block: copy },
        newColumnId: newColumnId!,
        newRowId: newRowId!,
        newTargetColumnId: newTargetColumnId!,
      } as Operation,
    };
  }
  const [newColumnId] = freshIds({ doc, types: ["column"] });
  return {
    kind: "op",
    op: {
      name: "placeBlockBeside",
      targetBlockId: blockId,
      side: "right",
      content: { kind: "new-block", block: copy },
      newColumnId: newColumnId!,
    } as Operation,
  };
}

export function planBlockCommand({
  doc,
  blockId,
  command,
}: {
  doc: EmailDocument;
  blockId: BlockId;
  command: BlockCommandId;
}): BlockCommandPlan {
  switch (command) {
    case "duplicateTarget": {
      const op = buildDuplicateBlockOperation({ doc, blockId });
      return op === null
        ? { kind: "nothing", reason: "That can't be duplicated" }
        : { kind: "op", op: op as Operation };
    }
    case "moveUp":
      return planMove({ doc, blockId, offset: -1 });
    case "moveDown":
      return planMove({ doc, blockId, offset: 1 });
    case "twoColumns":
      return planTwoColumns({ doc, blockId });
  }
}
