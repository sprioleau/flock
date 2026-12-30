/*
  The overlay's CSS zoom (draft frames render at the canvas zoom level):
  screen pixels per overlay pixel. 1 when the overlay is not zoomed.
*/
export function readOverlayZoom(overlayElement: HTMLElement): number {
  const layoutWidth = overlayElement.offsetWidth;
  if (layoutWidth <= 0) {
    return 1;
  }
  const zoom = overlayElement.getBoundingClientRect().width / layoutWidth;
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}
