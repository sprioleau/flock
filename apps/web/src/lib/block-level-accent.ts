import type { Block, BlockType } from "@flock/email-sdk";

/*
  Canvas outline treatments for blocks.

  One colour per STATE, not per nesting level: the selection, the selected
  block's parent, a hover-preview from the breadcrumb, the pointer guide and
  a drop target each have their own token (globals.css, --canvas-*). The old
  four level hues (sky, violet, orange, fuchsia) competed with persona and
  agent colours and with the active draft ring, and the breadcrumb bar now
  names the level in words, so colour no longer has to.

  Every stroke width and outward offset is divided by --canvas-zoom (set on
  the canvas scene by DraftFramesCanvas), so outlines keep the same on-screen
  weight at 30%, 70% and 150%.

  Geometry differs by level, and is shared by every state of that level so
  nothing moves when a dashed preview becomes the solid selection:
  - content (leaves) draw a few pixels OUTSIDE their bounds, so a stroke
    never sits on the glyphs of a text block with no side padding;
  - sections clip to the email content width (--email-content-width, set by
    EditorCanvas) instead of running across the full-bleed band;
  - rows and columns draw on their own bounds.
*/
export type BlockLevel = "content" | "column" | "row" | "section";

export type BlockOutlineState = "selected" | "preview" | "parent" | "pointer" | "drop";

/*
  Exhaustive by construction: a new SDK block type breaks this record until
  someone decides its level. `root` never gets a BlockShell.
*/
const BLOCK_TYPE_LEVELS: Record<BlockType, BlockLevel> = {
  root: "section",
  section: "section",
  row: "row",
  column: "column",
  text: "content",
  button: "content",
  image: "content",
  divider: "content",
  link: "content",
  code: "content",
  spacer: "content",
};

type BlockLike = Pick<Block, "type">;

export function getBlockLevel({ block }: { block: BlockLike }): BlockLevel {
  return BLOCK_TYPE_LEVELS[block.type];
}

/*
  Where the ::after overlay sits. Class strings are written out in full:
  Tailwind cannot see assembled names.
*/
const LEVEL_GEOMETRY_CLASS_NAMES: Record<BlockLevel, string> = {
  /*
    Leaves draw 4px outside their bounds so the stroke clears the glyphs,
    except a leaf flush with the email's side, whose outline comes in so the
    frame cannot clip it (BlockShell marks it data-outline-flush).
  */
  content:
    "after:inset-[calc(-4px/var(--canvas-zoom,1))] data-[outline-flush]:after:inset-x-0 data-[outline-flush-y]:after:inset-y-0",
  column: "after:inset-0",
  row: "after:inset-0",
  section:
    "after:inset-y-0 after:inset-x-[max(0px,calc(50%-var(--email-content-width,600px)/2))]",
};

/*
  Stroke per state. SOLID means "this block IS the selection" and nothing
  else wears it; everything else is dashed.
  - selected: 3px solid selection colour.
  - preview: 2px dashed selection colour (a breadcrumb segment is hovered;
    clicking it makes this the solid selection).
  - parent: faint 1.5px dashed selection colour on the selected block's
    parent, so the container you would climb to is visible.
  - pointer: 1px dashed guide, ONLY on the innermost hovered block (`:hover`
    matches every ancestor, so ancestors holding a hovered block opt out).
  - drop: the container a drag would land in, in the drop token with a tint
    no other state uses.
*/
const STATE_STROKE_CLASS_NAMES: Record<BlockOutlineState, string> = {
  selected:
    "after:border-solid after:border-canvas-selection after:border-[length:calc(3px/var(--canvas-zoom,1))]",
  preview:
    "after:border-dashed after:border-canvas-selection after:border-[length:calc(2px/var(--canvas-zoom,1))]",
  parent:
    "after:border-dashed after:border-canvas-selection/55 after:border-[length:calc(1.5px/var(--canvas-zoom,1))]",
  pointer:
    "after:border-dashed after:border-canvas-guide [&:hover:not(:has([data-block-id]:hover))]:after:border-[length:calc(1px/var(--canvas-zoom,1))]",
  drop: "bg-canvas-drop-tint after:border-dashed after:border-canvas-drop after:border-[length:calc(2px/var(--canvas-zoom,1))]",
};

/*
  The full ::after outline class string for a block in a state.
*/
export function getBlockOutlineClassName({
  block,
  state,
}: {
  block: BlockLike;
  state: BlockOutlineState;
}): string {
  return `${LEVEL_GEOMETRY_CLASS_NAMES[getBlockLevel({ block })]} ${STATE_STROKE_CLASS_NAMES[state]}`;
}
