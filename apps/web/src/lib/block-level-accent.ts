import type { Block, BlockType } from "@flock/email-sdk";

/*
  Canvas outline treatments for blocks.

  Colour says the LEVEL, stroke says the STATE. Each nesting level owns a
  hue (globals.css, --canvas-level-*): content sky, column violet, row
  orange, section emerald. The same hue marks the outline, the block tag,
  the breadcrumb and the Layers icon, so you can tell a column from its row
  at a glance. Solid vs dashed and stroke weight say selected, preview,
  parent or pointer. Only a drop target swaps to its own token and tint.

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
/*
  Sets the level's hue on the shell as --block-level-color (strokes) and
  --block-level-strong (tag fill). Nested shells set their own, so each
  block reads its own level.
*/
const LEVEL_COLOR_CLASS_NAMES: Record<BlockLevel, string> = {
  content:
    "[--block-level-color:var(--canvas-level-content)] [--block-level-strong:var(--canvas-level-content-strong)]",
  column:
    "[--block-level-color:var(--canvas-level-column)] [--block-level-strong:var(--canvas-level-column-strong)]",
  row: "[--block-level-color:var(--canvas-level-row)] [--block-level-strong:var(--canvas-level-row-strong)]",
  section:
    "[--block-level-color:var(--canvas-level-section)] [--block-level-strong:var(--canvas-level-section-strong)]",
};

/*
  The level's hue as a text colour, for icons in app chrome (Layers).
*/
const LEVEL_TEXT_CLASS_NAMES: Record<BlockLevel, string> = {
  content: "text-canvas-level-content",
  column: "text-canvas-level-column",
  row: "text-canvas-level-row",
  section: "text-canvas-level-section",
};

/*
  The level's strong fill with white text, for the selected block's tag
  and the current breadcrumb segment.
*/
const LEVEL_FILL_CLASS_NAMES: Record<BlockLevel, string> = {
  content: "bg-canvas-level-content-strong text-white",
  column: "bg-canvas-level-column-strong text-white",
  row: "bg-canvas-level-row-strong text-white",
  section: "bg-canvas-level-section-strong text-white",
};

export function getBlockLevelTextClassName({ level }: { level: BlockLevel }): string {
  return LEVEL_TEXT_CLASS_NAMES[level];
}

export function getBlockLevelFillClassName({ level }: { level: BlockLevel }): string {
  return LEVEL_FILL_CLASS_NAMES[level];
}

/*
  Layers rows carry a display kind (heading and logo are text and image
  blocks shown under their own names); anything that is not a container is
  content.
*/
export function getLevelForKind({ kind }: { kind: string }): BlockLevel {
  return kind === "section" || kind === "row" || kind === "column" ? kind : "content";
}

const LEVEL_GEOMETRY_CLASS_NAMES: Record<BlockLevel, string> = {
  /*
    Leaves draw up to 4 screen px outside their bounds so the stroke clears
    the glyphs, but never past their parent's edge (or the email's): per
    side, BlockShell's measureOutlineInsets sets --outline-<side> to the
    smaller of 4px and the room to that edge, in screen pixels.
  */
  content:
    "after:top-[calc(var(--outline-top,-4px)/var(--canvas-zoom,1))] after:right-[calc(var(--outline-right,-4px)/var(--canvas-zoom,1))] after:bottom-[calc(var(--outline-bottom,-4px)/var(--canvas-zoom,1))] after:left-[calc(var(--outline-left,-4px)/var(--canvas-zoom,1))]",
  column: "after:inset-0",
  row: "after:inset-0",
  section:
    "after:inset-y-0 after:inset-x-[max(0px,calc(50%-var(--email-content-width,600px)/2))]",
};

/*
  Stroke per state. SOLID means "this block IS the selection" and nothing
  else wears it; everything else is dashed.
  - selected: 3px solid level colour.
  - preview: 2px dashed level colour (a breadcrumb segment is hovered;
    clicking it makes this the solid selection).
  - parent: faint 1.5px dashed level colour on the selected block's
    parent, so the container you would climb to is visible.
  - pointer: 1px dashed level colour at 70%, ONLY on the innermost hovered block (`:hover`
    matches every ancestor, so ancestors holding a hovered block opt out).
  - drop: the container a drag would land in, in the drop token with a tint
    no other state uses.
*/
const STATE_STROKE_CLASS_NAMES: Record<BlockOutlineState, string> = {
  selected:
    "after:border-solid after:border-(color:--block-level-color) after:border-[length:calc(3px/var(--canvas-zoom,1))]",
  preview:
    "after:border-dashed after:border-(color:--block-level-color) after:border-[length:calc(2px/var(--canvas-zoom,1))]",
  parent:
    "after:border-dashed after:border-(color:--block-level-color)/55 after:border-[length:calc(1.5px/var(--canvas-zoom,1))]",
  pointer:
    "after:border-dashed after:border-(color:--block-level-color)/70 [&:hover:not(:has([data-block-id]:hover))]:after:border-[length:calc(1px/var(--canvas-zoom,1))]",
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
  const level = getBlockLevel({ block });
  return `${LEVEL_COLOR_CLASS_NAMES[level]} ${LEVEL_GEOMETRY_CLASS_NAMES[level]} ${STATE_STROKE_CLASS_NAMES[state]}`;
}
