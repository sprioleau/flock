/*
  Fired on window by DraftFramesCanvas when the canvas zoom changes, so
  screen-size chrome can re-measure (a zoom change resizes nothing in CSS
  pixels, so no ResizeObserver sees it).
*/
export const CANVAS_ZOOM_CHANGE_EVENT = "flock:canvas-zoom-change";
