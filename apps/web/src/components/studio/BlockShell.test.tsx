import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createEmptyDocument,
  type Block,
  type BlockId,
  type BlockType,
} from "@flock/email-sdk";
import { createDefaultColumnsPreset, createDefaultLeafBlock, createDefaultSection } from "./block-defaults";

/*
  The shell's OUTLINE STATE MACHINE, checked without a DOM (vitest.config.ts
  pins `environment: "node"`): the component is called as a plain function
  over stubbed hooks and the className it computes is read off the element it
  returns. Placement is CSS and belongs to the browser pass; the class string
  is where the real bugs live, because `cn` is tailwind-merge and a later
  conflicting class silently deletes an earlier one.

  Load-bearing here:
  - exactly one outline state per block, in priority order (drop target,
    selection, breadcrumb preview, the selection's parent, pointer guide);
  - only the selection is SOLID, and each state has its own token;
  - the pointer guide shows on the innermost hovered block only.
*/

interface EditorStubState {
  selectedBlockId: BlockId | null;
  editingBlockId: BlockId | null;
  hoverPreviewBlockId: BlockId | null;
}

const editorState: EditorStubState = vi.hoisted(() => ({
  selectedBlockId: null,
  editingBlockId: null,
  hoverPreviewBlockId: null,
}));

const dragState: { dropContainerId: BlockId | null } = vi.hoisted(() => ({
  dropContainerId: null,
}));

vi.mock("@/lib/editor-store", () => ({
  useEditorStore: (selector: (state: unknown) => unknown) =>
    selector({
      ...editorState,
      doc: stubDoc,
      documentId: "doc_aaaa",
      selectBlock: vi.fn(),
      startTextEditing: vi.fn(),
    }),
}));

vi.mock("./dnd/drag-drop-store", () => ({
  buildCanvasDraggableId: () => "doc_aaaa:blk",
  /*
    The shell's own selector reads dragSource/dropTarget; feeding it a shaped
    state keeps THAT predicate under test rather than stubbing its result.
  */
  useCanvasDragStore: (selector: (state: unknown) => unknown) =>
    selector({
      dragSource: dragState.dropContainerId === null ? null : { kind: "palette" },
      dropTarget:
        dragState.dropContainerId === null
          ? null
          : {
              isNoop: false,
              kind: "insert",
              parentId: dragState.dropContainerId,
              documentId: "doc_aaaa",
            },
    }),
}));

vi.mock("@dnd-kit/core", () => ({
  useDraggable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: () => {},
    setActivatorNodeRef: () => {},
    isDragging: false,
  }),
}));

/*
  Selection chrome and presence chrome are their own components' business.
*/
vi.mock("./BlockActionRow", () => ({ BlockActionRow: () => null }));
vi.mock("./BlockSuggestionPill", () => ({ BlockSuggestionPill: () => null }));
vi.mock("./presence/BlockPresenceIndicator", () => ({ BlockPresenceIndicator: () => null }));

import { BlockShell, getSelectionChromePlacement } from "./BlockShell";

/*
  One real block of each level, built with the app's own factories so the
  types under test are the ones the schema actually produces.
*/
const section = createDefaultSection("sec_aaaa");
const preset = createDefaultColumnsPreset({
  columnCount: 2,
  sectionId: section.id,
  doc: createEmptyDocument(),
});

function requireBlock(type: BlockType): Block {
  const found = preset.blocks.find((block) => block.type === type);
  if (found === undefined) {
    throw new Error(`the columns preset produced no ${type} block`);
  }
  return found;
}

const row = requireBlock("row");
const column = requireBlock("column");
/*
  Preset columns are empty slots, so the leaf is built into the first one.
*/
const leaf = createDefaultLeafBlock({
  type: "spacer",
  id: "spc_aaaa",
  parentId: column.id,
  doc: createEmptyDocument(),
});
const everyLevel = [leaf, column, row, section];

/*
  The shell reads the document only to know whether it is the selection's
  parent, so the stub carries the preset's tree.
*/
const stubDoc: Record<string, Block> = vi.hoisted(() => ({}));
for (const block of [section, ...preset.blocks, leaf]) {
  stubDoc[block.id] = block;
}

interface ElementWithProps extends ReactElement {
  props: Record<string, unknown>;
}

function shellClassName(block: Block): string {
  const element = BlockShell({ block, children: null }) as ElementWithProps;
  return String(element.props.className ?? "");
}

beforeEach(() => {
  editorState.selectedBlockId = null;
  editorState.editingBlockId = null;
  editorState.hoverPreviewBlockId = null;
  dragState.dropContainerId = null;
});

describe("the selected block", () => {
  it("is the only block with a SOLID stroke, in its level colour", () => {
    for (const block of everyLevel) {
      editorState.selectedBlockId = block.id;
      const className = shellClassName(block);
      expect(className).toContain("after:border-solid");
      expect(className).toContain("after:border-(color:--block-level-color) ");
      for (const other of everyLevel.filter((candidate) => candidate !== block)) {
        expect(shellClassName(other)).not.toContain("after:border-solid");
      }
    }
  });

  it("draws a leaf's outline outside its bounds so the stroke clears the glyphs", () => {
    editorState.selectedBlockId = leaf.id;
    for (const side of ["top", "right", "bottom", "left"]) {
      expect(shellClassName(leaf)).toContain(`after:${side}-[calc(var(--outline-${side},-4px)/var(--canvas-zoom,1))]`);
    }
  });

  it("clips a section's outline to the email content width", () => {
    editorState.selectedBlockId = section.id;
    expect(shellClassName(section)).toContain("var(--email-content-width");
  });

  it("raises itself to z-10 so its chrome sits above every outline", () => {
    editorState.selectedBlockId = section.id;
    expect(shellClassName(section)).toContain("z-10");
  });
});

describe("the selection's parent", () => {
  it("wears a faint dashed outline in its level colour", () => {
    editorState.selectedBlockId = leaf.id;
    const parent = stubDoc[leaf.parentId ?? ""]!;
    const className = shellClassName(parent);
    expect(className).toContain("after:border-dashed");
    expect(className).toContain("after:border-(color:--block-level-color)/55");
  });

  it("is not drawn on grandparents", () => {
    editorState.selectedBlockId = leaf.id;
    expect(shellClassName(row)).not.toContain("after:border-(color:--block-level-color)/55");
  });
});

describe("the breadcrumb hover-preview", () => {
  it("dashes the previewed ancestor in its level colour", () => {
    editorState.selectedBlockId = leaf.id;
    editorState.hoverPreviewBlockId = section.id;
    const className = shellClassName(section);
    expect(className).toContain("after:border-dashed");
    expect(className).toContain("after:border-(color:--block-level-color) ");
  });

  it("never downgrades the block that is ALSO the selection", () => {
    editorState.selectedBlockId = section.id;
    editorState.hoverPreviewBlockId = section.id;
    expect(shellClassName(section)).toContain("after:border-solid");
  });
});

describe("the pointer guide", () => {
  it("shows only on the innermost hovered block", () => {
    const className = shellClassName(row);
    expect(className).toContain("after:border-(color:--block-level-color)/70");
    expect(className).toContain("[&:hover:not(:has([data-block-id]:hover))]:after:border-");
    expect(className).not.toContain("hover:after:border ");
  });
});

describe("the drop target", () => {
  it("gets its own token and tint, distinct from hover and selection", () => {
    dragState.dropContainerId = column.id;
    const className = shellClassName(column);
    expect(className).toContain("bg-canvas-drop-tint");
    expect(className).toContain("after:border-canvas-drop");
    expect(className).not.toContain("after:border-(color:--block-level-color)");
  });

  it("wins over a selected container during a drag", () => {
    dragState.dropContainerId = section.id;
    editorState.selectedBlockId = section.id;
    const className = shellClassName(section);
    expect(className).toContain("after:border-canvas-drop");
    expect(className).not.toContain("after:border-solid");
  });

  it("stays off every block that is not the drop target", () => {
    dragState.dropContainerId = column.id;
    expect(shellClassName(row)).not.toContain("bg-canvas-drop-tint");
  });
});

describe("selection chrome placement", () => {
  const sizes = { tagHeight: 34, toolbarHeight: 40 };

  it("puts the name tag above the block and the toolbar below it", () => {
    expect(getSelectionChromePlacement({ roomAbove: 200, roomBelow: 200, ...sizes })).toEqual({
      tag: "above",
      toolbar: "below",
    });
  });

  it("flips the tag below the first block, where the frame clips the top", () => {
    expect(getSelectionChromePlacement({ roomAbove: 10, roomBelow: 300, ...sizes })).toEqual({
      tag: "below",
      toolbar: "below",
    });
  });

  it("flips the toolbar above the last block, where the frame clips the bottom", () => {
    expect(getSelectionChromePlacement({ roomAbove: 300, roomBelow: 10, ...sizes })).toEqual({
      tag: "above",
      toolbar: "above",
    });
  });

  it("never stacks both on a side too small for the two of them", () => {
    expect(getSelectionChromePlacement({ roomAbove: 10, roomBelow: 50, ...sizes })).toEqual({
      tag: "above",
      toolbar: "below",
    });
  });
});
