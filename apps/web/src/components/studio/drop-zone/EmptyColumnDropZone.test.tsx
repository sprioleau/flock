import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyOperation,
  createEmptyDocument,
  type BlockId,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import type { EditorStoreApi } from "@/lib/editor-store";
import { createDefaultColumnsPreset, createDefaultSection } from "../block-defaults";
import type { DragSource, DropTarget } from "../dnd/drag-drop-store";

/*
  The zone as a person meets it (vitest runs in node: static markup over
  stubbed stores) and the picker's insertion through a real document.
*/

const dragState: { dragSource: DragSource | null; dropTarget: DropTarget | null } = vi.hoisted(() => ({
  dragSource: null,
  dropTarget: null,
}));
const frame: { doc: Record<string, unknown> } = vi.hoisted(() => ({ doc: {} }));

vi.mock("@/lib/editor-store", () => ({
  useEditorStore: (selector: (state: unknown) => unknown) => selector({ documentId: null, doc: frame.doc }),
  useEditorStoreApi: () => ({ getState: () => ({ documentId: null, doc: frame.doc }) }),
}));

vi.mock("../dnd/drag-drop-store", () => ({
  useCanvasDragStore: (selector: (state: unknown) => unknown) => selector(dragState),
}));

vi.mock("../brand-kit/useConfirmedBrandLogo", () => ({ useConfirmedBrandLogo: () => null }));

import { addPaletteItem } from "../add-blocks/use-click-to-add";
import { EMPTY_COLUMN_PICKER_ITEMS } from "./empty-column-drop-zone";
import { EmptyColumnDropZone } from "./EmptyColumnDropZone";

function buildEmptySlotDoc(): { doc: EmailDocument; emptyId: BlockId } {
  const sectionId = "sec_aaaa" as BlockId;
  const base = applyOperation(createEmptyDocument(), {
    name: "addSection",
    section: createDefaultSection(sectionId),
    index: 0,
  });
  if (!base.isOk) throw new Error("fixture section failed");
  const preset = createDefaultColumnsPreset({ columnCount: 2, sectionId, doc: base.doc });
  const withRow = applyOperation(base.doc, {
    name: "restoreBlocks",
    blocks: preset.blocks,
    parentId: sectionId,
    index: 0,
  });
  if (!withRow.isOk) throw new Error("fixture row failed");
  return { doc: withRow.doc, emptyId: withRow.doc[preset.rowId]!.childrenIds[1] as BlockId };
}

beforeEach(() => {
  dragState.dragSource = null;
  dragState.dropTarget = null;
});

describe("EmptyColumnDropZone", () => {
  it("rests as a named plus button over “Add a block”", () => {
    const { doc, emptyId } = buildEmptySlotDoc();
    frame.doc = doc;
    const markup = renderToStaticMarkup(<EmptyColumnDropZone columnId={emptyId} />);
    expect(markup).toContain('aria-label="Add a block to this column"');
    expect(markup).toContain("Add a block");
    expect(markup).toContain("border-dashed");
    expect(markup).not.toContain("ring-primary");
  });

  it("lights up and says what will land while a compatible drag hovers it", () => {
    const { doc, emptyId } = buildEmptySlotDoc();
    frame.doc = doc;
    const imageItem = EMPTY_COLUMN_PICKER_ITEMS.find((item) => item.id === "image")!;
    dragState.dragSource = { kind: "palette", item: imageItem };
    dragState.dropTarget = {
      kind: "insert",
      documentId: null,
      parentId: emptyId,
      beforeChildId: null,
      isNoop: false,
      indicatorLine: null,
    };
    const markup = renderToStaticMarkup(<EmptyColumnDropZone columnId={emptyId} />);
    expect(markup).toContain("Drop to add Image");
    expect(markup).toContain("ring-primary");
  });
});

describe("picking a block from the empty column's picker", () => {
  it("dispatches ONE op that makes the block the column's first child, then selects it", () => {
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const { doc, emptyId } = buildEmptySlotDoc();
    let current = doc;
    const dispatched: Operation[] = [];
    let selectedId: BlockId | null = null;
    const store = {
      getState: () => ({
        doc: current,
        documentId: null,
        selectedBlockId: null,
        dispatch: (op: Operation) => {
          dispatched.push(op);
          const result = applyOperation(current, op);
          if (result.isOk) {
            current = result.doc;
          }
          return { ...result, op };
        },
        selectBlock: (blockId: BlockId | null) => {
          selectedId = blockId;
        },
      }),
    } as unknown as EditorStoreApi;
    const buttonItem = EMPTY_COLUMN_PICKER_ITEMS.find((item) => item.id === "button")!;

    const newBlockId = addPaletteItem({
      item: buttonItem,
      brandLogo: null,
      target: { containerId: emptyId, store },
    });

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({ name: "addBlock", parentId: emptyId, index: 0 });
    expect(current[emptyId]?.childrenIds).toEqual([newBlockId]);
    expect(current[newBlockId!]?.type).toBe("button");
    expect(selectedId).toBe(newBlockId);
    vi.unstubAllGlobals();
  });
});
