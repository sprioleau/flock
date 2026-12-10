/*
  The room the editor canvas leaves above and below an email: space for the
  first block's name tag on top and the selected block's toolbar underneath.
  It is canvas chrome, not part of the email, so the exported HTML has none.
  Rendered previews (the mobile column, every dark mode frame) add the same
  room so switching between the editor and a preview never makes the email
  jump or lose its margins. Values are screen pixels, divided by the scene's
  --canvas-zoom so they stay the same size on screen at every zoom.
*/
export const CANVAS_HEADROOM_TOP_SCREEN_PX = 34;
export const CANVAS_HEADROOM_BOTTOM_SCREEN_PX = 48;
export const CANVAS_HEADROOM_BOTTOM_MIN_PX = 40;

export const CANVAS_HEADROOM_TOP_CSS = `calc(${CANVAS_HEADROOM_TOP_SCREEN_PX}px / var(--canvas-zoom, 1))`;
export const CANVAS_HEADROOM_BOTTOM_CSS = `max(${CANVAS_HEADROOM_BOTTOM_MIN_PX}px, calc(${CANVAS_HEADROOM_BOTTOM_SCREEN_PX}px / var(--canvas-zoom, 1)))`;
