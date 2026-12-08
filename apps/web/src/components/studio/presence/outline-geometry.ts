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

/*
  The email's content column on screen: the canvas root's horizontal
  centre, plus or minus half the content width (--email-content-width,
  scaled by the canvas zoom), intersected with what the overlay can show.
  Full-width sections span the whole canvas band, wider than the email's
  own content, and the frame clips that band at the card's edges; the
  user's selection outline already stops at the content width, so the
  agent's outline uses the same column and keeps all four strokes.
*/
export function getEmailContentBounds({
  root,
  overlay,
  contentWidth,
}: {
  root: ScreenRect;
  overlay: ScreenRect;
  /*
    On-screen content width, or null when the root does not declare one.
  */
  contentWidth: number | null;
}): ScreenRect {
  const bounds = {
    left: Math.max(root.left, overlay.left),
    top: Math.max(root.top, overlay.top),
    right: Math.min(root.right, overlay.right),
    bottom: Math.min(root.bottom, overlay.bottom),
  };
  if (contentWidth === null || !Number.isFinite(contentWidth) || contentWidth <= 0) {
    return bounds;
  }
  const centre = (root.left + root.right) / 2;
  return {
    ...bounds,
    left: Math.max(bounds.left, centre - contentWidth / 2),
    right: Math.min(bounds.right, centre + contentWidth / 2),
  };
}
