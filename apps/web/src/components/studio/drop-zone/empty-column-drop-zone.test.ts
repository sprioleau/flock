import { describe, expect, it } from "vitest";
import {
  applyOperation,
  createEmptyDocument,
  type BlockId,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import { buildLayerTree } from "@/lib/block-layers";
import { getBlockPathLabel } from "@/lib/block-display-label";
import { deleteBlockAndReselect } from "@/lib/block-deletion";
import { createDefaultColumnsPreset, createDefaultLeafBlock, createDefaultSection } from "../block-defaults";
import { PALETTE_GROUPS, type PaletteItem } from "../add-blocks/palette-items";
import type { DropTarget } from "../dnd/drag-drop-store";
import {
  describeEmptyColumnSlots,
  EMPTY_COLUMN_PICKER_ITEMS,
  getEmptyColumnDropLabel,
} from "./empty-column-drop-zone";

function apply(doc: EmailDocument, op: Operation): EmailDocument {
  const result = applyOperation(doc, op);
  if (!result.isOk) {
    throw new Error(`fixture apply failed: ${JSON.stringify(result.errors)}`);
  }
  return result.doc;
}

/*
  root > sec_aaaa > row [column A (text), column B (empty)]
*/
function buildSlotFixture(): { doc: EmailDocument; rowId: BlockId; filledId: BlockId; emptyId: BlockId } {
  const sectionId = "sec_aaaa" as BlockId;
  let doc = apply(createEmptyDocument(), {
    name: "addSection",
    section: createDefaultSection(sectionId),
    index: 0,
  });
  const preset = createDefaultColumnsPreset({ columnCount: 2, sectionId, doc });
  doc = apply(doc, { name: "restoreBlocks", blocks: preset.blocks, parentId: sectionId, index: 0 });
  const [filledId, emptyId] = doc[preset.rowId]!.childrenIds as readonly BlockId[];
  doc = apply(doc, {
    name: "addBlock",
    block: createDefaultLeafBlock({ type: "text", id: "txt_aaaa", parentId: filledId!, doc }),
    parentId: filledId!,
    index: 0,
  });
  return { doc, rowId: preset.rowId, filledId: filledId!, emptyId: emptyId! };
}

const textItem = PALETTE_GROUPS[0]!.items.find((item) => item.id === "text") as PaletteItem;

function insertInto(columnId: BlockId, overrides: Partial<DropTarget> = {}): DropTarget {
  return {
    kind: "insert",
    documentId: null,
    parentId: columnId,
    beforeChildId: null,
    isNoop: false,
    indicatorLine: null,
    ...overrides,
  } as DropTarget;
}

describe("the empty column's block picker", () => {
  it("offers exactly the Blocks tab's content leaves, with the palette's own labels and icons", () => {
    const contentGroup = PALETTE_GROUPS.find((group) => group.label === "Content")!;
    expect(EMPTY_COLUMN_PICKER_ITEMS).toEqual(contentGroup.items);
    expect(EMPTY_COLUMN_PICKER_ITEMS.map((item) => item.label)).toEqual(
      expect.arrayContaining(["Text", "Image", "Button", "Spacer", "Divider", "Link", "Code"]),
    );
  });

  it("never offers structure a column cannot hold", () => {
    expect(EMPTY_COLUMN_PICKER_ITEMS.every((item) => item.kind === "leaf")).toBe(true);
  });
});

describe("the drop zone's hover label", () => {
  it("names the palette block that would land in THIS slot", () => {
    const { doc, emptyId } = buildSlotFixture();
    expect(
      getEmptyColumnDropLabel({
        columnId: emptyId,
        documentId: null,
        doc,
        dragSource: { kind: "palette", item: textItem },
        dropTarget: insertInto(emptyId),
      }),
    ).toBe("Drop to add Text");
  });

  it("says an existing block moves rather than adds", () => {
    const { doc, emptyId } = buildSlotFixture();
    expect(
      getEmptyColumnDropLabel({
        columnId: emptyId,
        documentId: null,
        doc,
        dragSource: { kind: "existing-block", blockId: "txt_aaaa" as BlockId, documentId: null },
        dropTarget: insertInto(emptyId),
      }),
    ).toBe("Drop to move Text");
  });

  it("stays quiet with no drag, for another slot, in another frame, or on a no-op", () => {
    const { doc, emptyId, filledId } = buildSlotFixture();
    const dragSource = { kind: "palette" as const, item: textItem };
    const base = { columnId: emptyId, documentId: null, doc };
    expect(getEmptyColumnDropLabel({ ...base, dragSource: null, dropTarget: insertInto(emptyId) })).toBeNull();
    expect(getEmptyColumnDropLabel({ ...base, dragSource, dropTarget: null })).toBeNull();
    expect(getEmptyColumnDropLabel({ ...base, dragSource, dropTarget: insertInto(filledId) })).toBeNull();
    expect(
      getEmptyColumnDropLabel({
        ...base,
        dragSource,
        dropTarget: insertInto(emptyId, { documentId: "doc_other" as DropTarget["documentId"] }),
      }),
    ).toBeNull();
    expect(
      getEmptyColumnDropLabel({ ...base, dragSource, dropTarget: insertInto(emptyId, { isNoop: true }) }),
    ).toBeNull();
  });
});

describe("the send warning copy", () => {
  it("counts the slots and says they are left out", () => {
    expect(describeEmptyColumnSlots(0)).toBeNull();
    expect(describeEmptyColumnSlots(1)).toBe(
      "This draft has 1 empty column slot. It will be left out of the email.",
    );
    expect(describeEmptyColumnSlots(2)).toBe(
      "This draft has 2 empty column slots. They will be left out of the email.",
    );
  });
});

describe("an empty column elsewhere in the studio", () => {
  it("shows in the layers tree and the breadcrumb like any column", () => {
    const { doc, emptyId } = buildSlotFixture();
    const [section] = buildLayerTree(doc);
    const row = section!.children[0]!;
    expect(row.children.map((layer) => layer.id)).toContain(emptyId);
    expect(row.children.find((layer) => layer.id === emptyId)!.children).toEqual([]);
    expect(getBlockPathLabel({ block: doc[emptyId]!, doc })).toBe("Column 2");
  });

  it("can be deleted, handing the selection to its sibling column", () => {
    const { doc, emptyId, filledId, rowId } = buildSlotFixture();
    let current = doc;
    let selectedId: BlockId | null = emptyId;
    const isRemoved = deleteBlockAndReselect({
      state: {
        doc: current,
        dispatch: (op) => {
          const result = applyOperation(current, op as Operation);
          if (result.isOk) {
            current = result.doc;
          }
          return result as never;
        },
        selectBlock: (blockId) => {
          selectedId = blockId;
        },
      },
      blockId: emptyId,
    });
    expect(isRemoved).toBe(true);
    expect(current[emptyId]).toBeUndefined();
    expect(current[rowId]?.childrenIds).toEqual([filledId]);
    expect(selectedId).toBe(filledId);
  });
});
