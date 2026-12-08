/*
  Where an agent's block outline goes, in screen pixels. It sits a few
  pixels outside the block but never past the email's own edges: the frame
  clips anything outside the email, so an outline drawn past a full-width
  block's sides lost its left and right strokes.
*/
export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function getClampedOutlineRect({
  block,
  bounds,
  outset,
}: {
  block: ScreenRect;
  bounds: ScreenRect;
  outset: number;
}): ScreenRect {
  return {
    left: Math.max(block.left - outset, bounds.left),
    top: Math.max(block.top - outset, bounds.top),
    right: Math.min(block.right + outset, bounds.right),
    bottom: Math.min(block.bottom + outset, bounds.bottom),
  };
}
