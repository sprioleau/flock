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
  How a frame whose shape differs from frame 1 is drawn: "fill" crops it to
  cover the frame (centered), "fit" shows it whole on white. Either way
  every frame of the GIF is one size.
*/
export const ANIMATION_FITS = ["fill", "fit"] as const;
export type AnimationFit = (typeof ANIMATION_FITS)[number];
export const DEFAULT_ANIMATION_FIT: AnimationFit = "fill";

/*
  Above this a GIF is slow to load on phones; the panel warns.
*/
export const LARGE_GIF_BYTES = 1024 * 1024;

