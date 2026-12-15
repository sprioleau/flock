/*
  Decides how a rendered email is downscaled and sliced before it is sent to
  the vision model. Emails are tall: one 700 by 3000 image costs many more
  tokens than the model needs and models read long strips poorly, so anything
  taller than `maxTileHeight` (after scaling to `targetWidth`) is cut into the
  fewest equal tiles that fit, each overlapping the previous one a little so a
  section on the seam is seen whole at least once.
*/

export type TilePlan = {
  width: number;
  height: number;
  /* Rectangles in the scaled image's coordinates, top to bottom. */
  tiles: Array<{ top: number; height: number }>;
};

export type TileOptions = {
  targetWidth: number;
  maxTileHeight: number;
  overlap: number;
};

export const EMAIL_TILE_OPTIONS: TileOptions = {
  targetWidth: 700,
  maxTileHeight: 1400,
  overlap: 60,
};

export const REFERENCE_TILE_OPTIONS: TileOptions = {
  targetWidth: 360,
  maxTileHeight: 720,
  overlap: 0,
};

export function planTiles(
  source: { width: number; height: number },
  options: TileOptions,
): TilePlan {
  const { width: sourceWidth, height: sourceHeight } = source;
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    throw new Error(`Bad image size ${sourceWidth}x${sourceHeight}`);
  }
  /* Never upscale: a narrow image keeps its width. */
  const width = Math.min(options.targetWidth, sourceWidth);
  const height = Math.max(1, Math.round((sourceHeight * width) / sourceWidth));
  if (height <= options.maxTileHeight) {
    return { width, height, tiles: [{ top: 0, height }] };
  }
  const step = options.maxTileHeight - options.overlap;
  const count = Math.ceil((height - options.overlap) / step);
  /*
    Equal tiles: each is (height + overlap * (count - 1)) / count tall, so the
    last one ends exactly at the bottom instead of being a thin sliver.
  */
  const tileHeight = Math.ceil(
    (height + options.overlap * (count - 1)) / count,
  );
  const tiles = Array.from({ length: count }, (_, index) => {
    const top = Math.min(
      index * (tileHeight - options.overlap),
      height - tileHeight,
    );
    return { top, height: tileHeight };
  });
  return { width, height, tiles };
}
