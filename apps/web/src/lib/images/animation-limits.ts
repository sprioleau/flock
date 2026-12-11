/*
  Animate tool limits, shared by the browser panel and the server (no
  Node imports here).
*/

export const MIN_ANIMATION_FRAMES = 2;
export const MAX_ANIMATION_FRAMES = 6;
export const MIN_FRAME_MS = 100;
export const MAX_FRAME_MS = 3000;
export const DEFAULT_FRAME_MS = 600;

/*
  Above this a GIF is slow to load on phones; the panel warns.
*/
export const LARGE_GIF_BYTES = 1024 * 1024;

