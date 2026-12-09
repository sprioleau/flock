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
import { getBlockLevel, getBlockOutlineClassName, type BlockOutlineState } from "@/lib/block-level-accent";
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
      onPointerEnter={(event) => {
        if (getBlockLevel({ block }) === "content") {
          measureOutlineInsets(event.currentTarget);
        }
      }}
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
          Selection chrome that never covers the block: the name tag above
          it, the action toolbar below it (BlockSelectionHeader) and, only
          when the live suggestion is about THIS block, the suggestion card
          beside it (see BlockSuggestionPill). The full path lives in the
          canvas breadcrumb bar, not on the block.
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
      <BlockPresenceIndicator
        blockId={block.id}
        isLocallySelected={isSelected}
        isSection={block.type === "section"}
      />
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
  toolbar centres on the block.
*/
function getScreenSizeStyle(side: ChromeSide): CSSProperties {
  return {
    transform: "scale(calc(1 / var(--canvas-zoom, 1)))",
    transformOrigin: side === "above" ? "bottom left" : "top left",
    width: "calc(100% * var(--canvas-zoom, 1))",
  };
}

export type ChromeSide = "above" | "below";

/*
  Where the selected block's two pieces of chrome go. The name tag prefers
  ABOVE the block and the toolbar prefers BELOW it, so neither ever covers
  the block's content. A piece without room on its side (the frame clips the
  email at the canvas root's edges) flips to the other side. When the block
  fills the visible email and neither side has room, each piece keeps its
  preferred side: being clipped by the frame edge is better than covering
  the content.
*/
export function getSelectionChromePlacement({
  roomAbove,
  roomBelow,
  tagHeight,
  toolbarHeight,
}: {
  roomAbove: number;
  roomBelow: number;
  tagHeight: number;
  toolbarHeight: number;
}): { tag: ChromeSide; toolbar: ChromeSide } {
  const isTagRoomAbove = tagHeight <= roomAbove;
  const isToolbarRoomBelow = toolbarHeight <= roomBelow;
  const tag: ChromeSide = !isTagRoomAbove && tagHeight <= roomBelow ? "below" : "above";
  const toolbar: ChromeSide = !isToolbarRoomBelow && toolbarHeight <= roomAbove ? "above" : "below";
  if (tag !== toolbar) {
    return { tag, toolbar };
  }
  /*
    Both pieces on one side: they stack, so that side needs room for both.
    If it has it, keep them together; otherwise fall back to preferences.
  */
  const room = tag === "above" ? roomAbove : roomBelow;
  return tagHeight + toolbarHeight <= room ? { tag, toolbar } : { tag: "above", toolbar: "below" };
}

/*
  A leaf's outline is drawn up to 4 screen px outside it. On each side the
  stroke may go only as far out as the room to its parent block's edge (an
  image filling its column, text ending at its column's bottom) or the
  email's edge, so a child's outline never pokes out of its parent's
  outline and the frame never clips it. The result is written per side as
  --outline-<side> (negative screen px; block-level-accent reads them and
  the selection tag aligns to --outline-left). Measured whenever the outline
  is drawn: on pointer enter and, while selected, on every layout change of
  the block or its parent.
*/
export const MAX_OUTLINE_OUTSET_PX = 4;

/*
  Screen px between the selection chrome (tag, toolbar) and the outline.
*/
const CHROME_GAP_PX = 4;

export function getOutlineContainer(shell: HTMLElement): HTMLElement | null {
  return (
    shell.parentElement?.closest<HTMLElement>("[data-block-id]") ??
    shell.closest<HTMLElement>("[data-dnd-canvas-root]")
  );
}

/*
  Where a container's outline is actually drawn, in screen px: its box moved
  in by its ::after insets (a section's outline spans the content width, not
  the full-bleed band). The insets are CSS px inside the zoomed scene.
*/
function getDrawnOutlineRect(container: HTMLElement): { top: number; right: number; bottom: number; left: number } {
  const rect = container.getBoundingClientRect();
  if (!container.hasAttribute("data-block-id")) {
    return rect;
  }
  const zoom = Number.parseFloat(getComputedStyle(container).getPropertyValue("--canvas-zoom")) || 1;
  const after = getComputedStyle(container, "::after");
  function inset(value: string): number {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed * zoom : 0;
  }
  return {
    top: rect.top + inset(after.top),
    right: rect.right - inset(after.right),
    bottom: rect.bottom - inset(after.bottom),
    left: rect.left + inset(after.left),
  };
}

export function measureOutlineInsets(shell: HTMLElement) {
  const container = getOutlineContainer(shell);
  if (container === null) {
    return;
  }
  const shellRect = shell.getBoundingClientRect();
  const containerRect = getDrawnOutlineRect(container);
  const room = {
    top: shellRect.top - containerRect.top,
    right: containerRect.right - shellRect.right,
    bottom: containerRect.bottom - shellRect.bottom,
    left: shellRect.left - containerRect.left,
  };
  for (const [side, distance] of Object.entries(room)) {
    const outset = Math.min(MAX_OUTLINE_OUTSET_PX, Math.max(0, Math.floor(distance)));
    shell.style.setProperty(`--outline-${side}`, `${-outset}px`);
  }
}

/*
  Free room above and below the block inside the frame, in screen pixels.
*/
function measureRoom(shell: HTMLElement): { roomAbove: number; roomBelow: number } {
  const canvasRoot = shell.closest<HTMLElement>("[data-dnd-canvas-root]");
  if (canvasRoot === null) {
    return { roomAbove: Number.POSITIVE_INFINITY, roomBelow: Number.POSITIVE_INFINITY };
  }
  const shellRect = shell.getBoundingClientRect();
  const rootRect = canvasRoot.getBoundingClientRect();
  return { roomAbove: shellRect.top - rootRect.top, roomBelow: rootRect.bottom - shellRect.bottom };
}

/*
  The selected block's chrome, at screen size and 4px off the block's
  outline (which sits up to 4px outside a leaf): the block-name tag
  (sentence case, 12px semibold, selection fill) above the block on the
  outline's left edge, and the action toolbar below the block, centred on
  it. A toolbar wider than a narrow block overflows both edges evenly.
  getSelectionChromePlacement flips either piece when the frame edge leaves
  no room on its side.
*/
function BlockSelectionHeader({ block, children }: { block: Block; children: ReactNode }) {
  const label = useEditorStore((state) => getBlockPathLabel({ block, doc: state.doc }));
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const tagRef = useRef<HTMLSpanElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [placement, setPlacement] = useState<{ tag: ChromeSide; toolbar: ChromeSide }>({
    tag: "above",
    toolbar: "below",
  });

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const tag = tagRef.current;
    const toolbar = toolbarRef.current;
    const shell = anchor?.parentElement ?? null;
    if (anchor === null || tag === null || toolbar === null || shell === null) {
      return;
    }
    function measure(): void {
      /*
        Read the refs fresh on every pass. A flip moves the tag and toolbar
        into the other zone, which mounts NEW elements; the ones captured
        when this effect ran are then detached and measure 0px tall, which
        used to flip the tag straight back above a top block, under the
        draft's title bar.
      */
      const currentTag = tagRef.current;
      const currentToolbar = toolbarRef.current;
      if (
        currentTag === null ||
        currentToolbar === null ||
        shell === null ||
        !currentTag.isConnected ||
        !currentToolbar.isConnected
      ) {
        return;
      }
      /*
        The gap plus the outline's outset plus the piece itself, in
        screen pixels.
      */
      const next = getSelectionChromePlacement({
        ...measureRoom(shell),
        tagHeight: currentTag.getBoundingClientRect().height + CHROME_GAP_PX + MAX_OUTLINE_OUTSET_PX,
        toolbarHeight: currentToolbar.getBoundingClientRect().height + CHROME_GAP_PX + MAX_OUTLINE_OUTSET_PX,
      });
      setPlacement((current) =>
        current.tag === next.tag && current.toolbar === next.toolbar ? current : next,
      );
    }
    function measureAll(): void {
      if (shell !== null && getBlockLevel({ block }) === "content") {
        measureOutlineInsets(shell);
      }
      measure();
    }
    measureAll();
    /*
      The parent is observed too: a sibling growing or a font loading moves
      the parent's edge without resizing this block, and the outline insets
      would otherwise be stale.
    */
    const container = getOutlineContainer(shell);
    const observer = new ResizeObserver(measureAll);
    observer.observe(tag);
    observer.observe(toolbar);
    observer.observe(shell);
    if (container !== null) {
      observer.observe(container);
    }
    window.addEventListener(CANVAS_ZOOM_CHANGE_EVENT, measureAll);
    window.addEventListener("resize", measureAll);
    return () => {
      observer.disconnect();
      window.removeEventListener(CANVAS_ZOOM_CHANGE_EVENT, measureAll);
      window.removeEventListener("resize", measureAll);
    };
    /*
      Re-run after a flip so the observer watches the newly mounted pieces.
    */
  }, [block, label, placement.tag, placement.toolbar]);

  const tagElement = (
    <span
      key="tag"
      ref={tagRef}
      /*
        Hidden while the block's text is being edited, like the toolbar:
        the formatting toolbar sits above the text and would cover it.
      */
      className="inline-flex h-[26px] shrink-0 select-none items-center self-start whitespace-nowrap rounded-[7px] bg-(--block-level-strong) px-2 text-xs font-semibold text-white shadow-sm in-data-editing:hidden"
      /*
        Left edge on the outline's left edge, which sits up to 4px outside
        the block.
      */
      style={{ marginLeft: "var(--outline-left, 0px)" }}
      data-testid={`block-tag-${block.id}`}
      data-side={placement.tag}
    >
      {label}
    </span>
  );
  const toolbarElement = (
    <div
      key="toolbar"
      ref={toolbarRef}
      /*
        Hidden while the block's text is being edited: the formatting
        bubble takes that spot below the text.
      */
      className="pointer-events-auto shrink-0 self-center in-data-editing:hidden"
      data-testid={`block-toolbar-${block.id}`}
      data-side={placement.toolbar}
    >
      {children}
    </div>
  );

  function renderZone(side: ChromeSide) {
    const pieces = [
      ...(placement.tag === side ? [tagElement] : []),
      ...(placement.toolbar === side ? [toolbarElement] : []),
    ];
    return (
      <div
        className={cn(
          "absolute left-0 flex flex-col gap-1",
          side === "above" ? "bottom-0" : "top-0",
        )}
        style={{
          ...getScreenSizeStyle(side),
          /*
            A constant 4px gap to the OUTLINE, not the block: the outline
            sits up to 4px outside the block on this side.
          */
          ...(side === "above"
            ? { paddingBottom: `calc(${CHROME_GAP_PX}px - var(--outline-top, 0px))` }
            : { paddingTop: `calc(${CHROME_GAP_PX}px - var(--outline-bottom, 0px))` }),
        }}
      >
        {/*
          Stacked on one side, the tag stays nearer the top: tag then toolbar.
        */}
        {pieces}
      </div>
    );
  }

  return (
    <div
      ref={anchorRef}
      className={cn(
        "pointer-events-none absolute inset-y-0 z-30",
        /*
          A section's chrome spans the email content width, like its
          outline, not the full-bleed band.
        */
        block.type === "section"
          ? "inset-x-[max(0px,calc(50%-var(--email-content-width,600px)/2))]"
          : "inset-x-0",
      )}
      data-testid={`block-selection-header-${block.id}`}
      {...{ [BLOCK_CHROME_ATTRIBUTE]: "" }}
      /*
        A fast double-click on the chrome must not reach the shell's
        double-click-to-edit handler.
      */
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div className="absolute inset-x-0 bottom-full h-0">{renderZone("above")}</div>
      <div className="absolute inset-x-0 top-full h-0">{renderZone("below")}</div>
    </div>
  );
}
