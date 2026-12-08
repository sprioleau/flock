"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useDraggable } from "@dnd-kit/core";
import { LEAF_BLOCK_TYPES, type Block, type BlockType } from "@flock/email-sdk";
import { getBlockPathLabel } from "@/lib/block-display-label";
import { getBlockOutlineClassName, type BlockOutlineState } from "@/lib/block-level-accent";
import { useEditorStore } from "@/lib/editor-store";
import { cn } from "@/lib/utils";
import { BlockActionRow } from "./BlockActionRow";
import { BLOCK_CHROME_ATTRIBUTE } from "./shortcuts/use-block-tree-keyboard";
import { BlockSuggestionPill } from "./BlockSuggestionPill";
import { buildCanvasDraggableId, useCanvasDragStore } from "./dnd/drag-drop-store";
import { BlockPresenceIndicator } from "./presence/BlockPresenceIndicator";

export interface BlockShellProps {
  block: Block;
  children: ReactNode;
  /*
    Extra classes on the wrapper (e.g. h-full for column fill).
  */
  className?: string;
}

/*
  Block types that can be picked up on the canvas: leaves move within and
  across sections/columns, and sections reorder among the root's children
  (owner decision 2026-07-31, reversing the Phase 2 arrows-only rule — the
  move up/down buttons stay as the keyboard-accessible path). Rows and
  columns remain non-draggable structure; sections and columns remain drop
  targets for leaves.
*/
const DRAGGABLE_BLOCK_TYPES: readonly BlockType[] = [...LEAF_BLOCK_TYPES, "section"];

/*
  The interactive wrapper every canvas block renders inside: hover outline,
  click-to-select, selection ring + block-type label, and the floating
  move-up / move-down / delete action row for the selected block.

  Drag-and-drop attaches here: the shell registers as a @dnd-kit draggable
  (activated from the grab handle in the action row), fades to a ghost while
  it is being dragged, and highlights when it is the container a valid drop
  would land in. Dragging is disabled while the block's inline text editor
  is open.
*/
export function BlockShell({ block, children, className }: BlockShellProps) {
  const isSelected = useEditorStore((state) => state.selectedBlockId === block.id);
  const isEditingText = useEditorStore((state) => state.editingBlockId === block.id);
  /*
    A breadcrumb chip on the SELECTED block is pointing at this one — draw
    the dashed preview of what clicking it would select. Never both: the
    selected block is never its own ancestor.
  */
  const isHoverPreviewed = useEditorStore(
    (state) => state.hoverPreviewBlockId === block.id && state.selectedBlockId !== block.id,
  );
  /*
    The selected block's direct parent wears a faint dashed outline, so the
    container Shift+Enter would climb to is always visible.
  */
  const isParentOfSelection = useEditorStore(
    (state) =>
      state.selectedBlockId !== null && state.doc[state.selectedBlockId]?.parentId === block.id,
  );
  const selectBlock = useEditorStore((state) => state.selectBlock);
  const startTextEditing = useEditorStore((state) => state.startTextEditing);
  const documentId = useEditorStore((state) => state.documentId);

  const isDraggableType = DRAGGABLE_BLOCK_TYPES.includes(block.type);
  /*
    Document-qualified id: several frames render live canvases in one
    DndContext, and forked sibling drafts share block ids (see
    buildCanvasDraggableId).
  */
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({
    id: buildCanvasDraggableId({ documentId, blockId: block.id }),
    disabled: !isDraggableType || isEditingText,
  });
  const isValidDropContainer = useCanvasDragStore(
    (state) =>
      state.dragSource !== null &&
      state.dropTarget !== null &&
      !state.dropTarget.isNoop &&
      /*
        Only stack-insert targets highlight their receiving container; a
        column-split target communicates through the vertical edge indicator
        (the "container" it creates doesn't exist yet).
      */
      state.dropTarget.kind === "insert" &&
      state.dropTarget.parentId === block.id &&
      /*
        Same id in a DIFFERENT frame (forked drafts share block ids) must
        not light up.
      */
      state.dropTarget.documentId === documentId,
  );

  /*
    Blocks with an in-place content editor: text (rich-text Tiptap session)
    and button (single-line label editor). Same gesture for both.
  */
  const isInlineEditableBlock = block.type === "text" || block.type === "button";

  /*
    One outline state at a time, in priority order: a drop landing zone
    (during a drag the drop target must win), the selection, a breadcrumb
    hover-preview, the selection's parent, then the pointer guide.
  */
  const outlineState: BlockOutlineState = isValidDropContainer
    ? "drop"
    : isSelected
      ? "selected"
      : isHoverPreviewed
        ? "preview"
        : isParentOfSelection
          ? "parent"
          : "pointer";

  const handleClick = (event: MouseEvent) => {
    /*
      Never let clicks bubble to the canvas (which clears the selection) —
      including clicks inside an open inline text editor.
    */
    event.stopPropagation();
    if (isEditingText) {
      return;
    }
    /*
      Canvas clicks select; they never follow block links (button/image href).
    */
    event.preventDefault();
    if (isInlineEditableBlock && isSelected) {
      /*
        Click-when-already-selected opens the inline editor (this also makes
        the second click of a double-click start the editing session).
      */
      startTextEditing(block.id);
      return;
    }
    selectBlock(block.id);
  };

  const handleDoubleClick = (event: MouseEvent) => {
    if (!isInlineEditableBlock || isEditingText) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    startTextEditing(block.id);
  };

  return (
    <div
      ref={setNodeRef}
      data-block-id={block.id}
      data-block-type={block.type}
      data-selected={isSelected || undefined}
      data-editing={isEditingText || undefined}
      data-dragging={isDragging || undefined}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      className={cn(
        "relative",
        isEditingText ? "cursor-auto" : "cursor-pointer",
        /*
          The outline is an ::after overlay drawn ABOVE the content (an
          inset box-shadow would paint under the block's own opaque
          background) and never shifts layout. Stacking ladder: presence
          border z-[5] < outline z-[6] < selected shell z-10 (carrying the
          tag and action row) < cursors z-20 < bubble menu and dnd chrome
          z-50. Geometry, stroke and colour come from block-level-accent.
        */
        "after:pointer-events-none after:absolute after:z-[6] after:transition-colors",
        getBlockOutlineClassName({ block, state: outlineState }),
        isSelected && "z-10",
        /*
          The source block ghosts while its lifted copy rides the overlay.
        */
        isDragging && "opacity-40",
        className,
      )}
    >
      {isSelected && (
        /*
          Selection chrome in two non-colliding zones: one header row above
          the block (name tag top-left, action row top-right) and, only when
          the live suggestion is about THIS block, the suggestion pill below
          it (see BlockSuggestionPill). The full path lives in the canvas
          breadcrumb bar, not on the block.
        */
        <>
          <BlockSelectionHeader block={block}>
            <BlockActionRow
              blockId={block.id}
              dragHandleRef={isDraggableType && !isEditingText ? setActivatorNodeRef : null}
              dragListeners={listeners}
              dragAttributes={attributes}
            />
          </BlockSelectionHeader>
          <BlockSuggestionPill blockId={block.id} />
        </>
      )}
      {/*
        Presence chrome (merge-notify): who ELSE is editing this block.
      */}
      <BlockPresenceIndicator blockId={block.id} isLocallySelected={isSelected} />
      {children}
    </div>
  );
}

/*
  Fired on window by DraftFramesCanvas when the canvas zoom changes, so
  screen-size chrome can re-measure (a zoom change resizes nothing in CSS
  pixels, so no ResizeObserver sees it).
*/
export const CANVAS_ZOOM_CHANGE_EVENT = "flock:canvas-zoom-change";

/*
  Counter-scales canvas chrome to SCREEN size: the canvas scene is zoomed
  with CSS zoom (--canvas-zoom), so content inside this transform renders at
  1 CSS pixel = 1 screen pixel at every zoom level. Width is exactly the
  block's on-screen width, so the tag lands on the block's left edge and the
  actions on its right edge.
*/
function getScreenSizeStyle(isInside: boolean): CSSProperties {
  return {
    transform: "scale(calc(1 / var(--canvas-zoom, 1)))",
    transformOrigin: isInside ? "top left" : "bottom left",
    width: "calc(100% * var(--canvas-zoom, 1))",
  };
}

/*
  Whether the header has room ABOVE the block inside the frame (the frame
  clips its email at the canvas root's top edge). Compared in screen pixels.
*/
function getHasRoomAbove({ shell, header }: { shell: HTMLElement; header: HTMLElement }): boolean {
  const canvasRoot = shell.closest<HTMLElement>("[data-dnd-canvas-root]");
  if (canvasRoot === null) {
    return true;
  }
  const roomAbove = shell.getBoundingClientRect().top - canvasRoot.getBoundingClientRect().top;
  return header.getBoundingClientRect().height <= roomAbove;
}

/*
  The header row on the selected block: the block-name tag (sentence case,
  12px semibold, selection fill) on the left and the action row on the
  right, both at screen size. It sits 8px above the block's top edge, which
  clears the selection stroke on leaves (drawn 4px outside the block). On a
  block too narrow for both, the action row moves to its own line above the
  tag (still right-aligned). When the frame's top edge would clip it (the
  first block, or a narrow block at low zoom), it moves inside the block's
  top edge instead.
*/
function BlockSelectionHeader({ block, children }: { block: Block; children: ReactNode }) {
  const label = useEditorStore((state) => getBlockPathLabel({ block, doc: state.doc }));
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [isInside, setIsInside] = useState(false);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const row = rowRef.current;
    const shell = anchor?.parentElement ?? null;
    if (anchor === null || row === null || shell === null) {
      return;
    }
    function measure(): void {
      if (row !== null && shell !== null) {
        setIsInside(!getHasRoomAbove({ shell, header: row }));
      }
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(shell);
    window.addEventListener(CANVAS_ZOOM_CHANGE_EVENT, measure);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener(CANVAS_ZOOM_CHANGE_EVENT, measure);
      window.removeEventListener("resize", measure);
    };
  }, [label]);

  return (
    <div
      ref={anchorRef}
      className={cn(
        "pointer-events-none absolute z-30 h-0",
        /*
          A section's header spans the email content width, like its
          outline, not the full-bleed band.
        */
        block.type === "section"
          ? "inset-x-[max(0px,calc(50%-var(--email-content-width,600px)/2))]"
          : "inset-x-0",
        isInside ? "top-0" : "bottom-full",
      )}
      data-testid={`block-selection-header-${block.id}`}
      data-placement={isInside ? "inside" : "above"}
      {...{ [BLOCK_CHROME_ATTRIBUTE]: "" }}
      /*
        A fast double-click on the chrome must not reach the shell's
        double-click-to-edit handler.
      */
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div
        ref={rowRef}
        className={cn(
          "absolute left-0 flex items-end justify-end gap-x-2 gap-y-1",
          isInside ? "top-0 flex-wrap px-2 pt-2" : "bottom-0 flex-wrap-reverse pb-2",
        )}
        style={getScreenSizeStyle(isInside)}
      >
        <span
          className={cn(
            "mr-auto inline-flex h-[26px] shrink-0 select-none items-center rounded-[7px] bg-canvas-selection px-2 text-xs font-semibold text-canvas-selection-foreground shadow-sm",
            !isInside && "-ml-1",
          )}
          data-testid={`block-tag-${block.id}`}
        >
          {label}
        </span>
        <div className="pointer-events-auto shrink-0">{children}</div>
      </div>
    </div>
  );
}
