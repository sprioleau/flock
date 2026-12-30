/*
  Where Flock's cursor rests on the block it is changing, in screen pixels.
  The pointer touches the block's lower edge and its pill hangs below, so
  neither covers the words being rewritten. A tall picture or section has
  room for both inside. The last block keeps them in too, since the frame
  would clip its underside, and so does a selected one, whose toolbar hangs
  there.
*/

export interface SpotRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/*
  How far down the block the pointer reaches, and the pointer plus its pill
  (pointer-presence.css) with a little air.
*/
const EDGE_OVERLAP_PX = 10;
const CURSOR_HEIGHT_PX = 62;
const TALL_BLOCK_PX = 150;
/*
  The pill ends in the gap between a selected block and its toolbar.
*/
const ABOVE_TOOLBAR_PX = 50;
/*
  On a selected one-line block the pointer comes in from above instead, off
  the label being changed.
*/
const ONE_LINE_BLOCK_PX = 70;
const ABOVE_LABEL_PX = 24;

/*
  A person's hand is never still: while it works, the cursor moves a little
  between these spots, as a share of the block's width and in pixels up.
*/
const DRIFT: readonly { x: number; up: number }[] = [
  { x: 0.56, up: 0 },
  { x: 0.64, up: 5 },
  { x: 0.5, up: 2 },
  { x: 0.6, up: 7 },
];

export function getAgentCursorSpot({
  block,
  overlayHeight,
  driftStep,
  isText,
  isSelected,
}: {
  /*
    Relative to the overlay.
  */
  block: SpotRect;
  overlayHeight: number;
  driftStep: number;
  isText: boolean;
  isSelected: boolean;
}): { left: number; top: number } {
  const drift = DRIFT[driftStep % DRIFT.length] ?? { x: 0.56, up: 0 };
  const bottom = block.top + block.height;
  const isInside = !isText && block.height >= TALL_BLOCK_PX;
  const restingTop = isSelected
    ? block.height < ONE_LINE_BLOCK_PX
      ? block.top - ABOVE_LABEL_PX
      : bottom - ABOVE_TOOLBAR_PX
    : isInside ? bottom - CURSOR_HEIGHT_PX : bottom - Math.min(EDGE_OVERLAP_PX, block.height / 2);
  return {
    left: block.left + block.width * drift.x,
    top: Math.max(0, Math.min(restingTop, overlayHeight - CURSOR_HEIGHT_PX) - drift.up),
  };
}
