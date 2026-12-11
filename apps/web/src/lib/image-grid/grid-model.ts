/*
  IMAGE GRID MODEL — the shape behind the image grid studio.

  A grid is a list of TRACKS, each holding one to three CELLS. In a
  "columns" grid a track is a column and its cells stack top to bottom; in
  a "rows" grid a track is a row and its cells sit left to right. Every grid
  the studio makes is one of these two "guillotine" shapes on purpose: it is
  exactly what an email table can hold (one row of column cells, or a stack
  of rows), so the same grid can be exported as live email blocks or baked
  into one image.

  Sizes are fractions: a grid's track sizes add up to 1, and so do each
  track's cell sizes. Pixels only appear in grid-geometry.ts.

  Everything here is pure and returns a new grid, so the studio can keep an
  undo trail and the tests can drive it without a DOM.
*/

export type GridOrientation = "columns" | "rows";

export interface GridImage {
  url: string;
  alt: string;
  /*
    The library asset the image came from, when it came from one.
  */
  assetId?: string;
  /*
    Where a cover crop centres, as fractions of the image (focal-point
    convention shared with image blocks). Unset is the centre.
  */
  focalPoint?: { x: number; y: number };
}

export interface GridCell {
  id: string;
  size: number;
  image: GridImage | null;
}

export interface GridTrack {
  id: string;
  size: number;
  cells: GridCell[];
}

export interface ImageGrid {
  orientation: GridOrientation;
  tracks: GridTrack[];
}

export interface GridCellAddress {
  trackIndex: number;
  cellIndex: number;
}

export const MAX_CELLS_PER_TRACK = 3;
export const MAX_TRACKS = 4;

/*
  Shuffle keeps every piece between these shares of its line, so no photo
  ends up a sliver and no layout reads as a mistake.
*/
export const SHUFFLE_MIN_SHARE = 0.2;
export const SHUFFLE_MAX_SHARE = 0.8;

/*
  Shuffled sizes land on 5% steps, so a shuffled grid reads as chosen
  (35 / 65) rather than as noise (37.4 / 62.6).
*/
const SHUFFLE_STEP = 0.05;

let idCounter = 0;

export function createGridId(prefix: "t" | "c"): string {
  idCounter += 1;
  return `${prefix}${idCounter.toString(36)}`;
}

/*
  A random source in [0, 1). Injected so tests are deterministic.
*/
export type RandomSource = () => number;

/* ------------------------------------------------------------------ */
/* Presets                                                             */
/* ------------------------------------------------------------------ */

export interface GridPreset {
  id: string;
  name: string;
  orientation: GridOrientation;
  /*
    One entry per track: its size, then its cells' sizes.
  */
  tracks: ReadonlyArray<{ size: number; cells: readonly number[] }>;
}

export const GRID_PRESETS: readonly GridPreset[] = [
  {
    id: "three-columns",
    name: "3 columns",
    orientation: "columns",
    tracks: [
      { size: 1 / 3, cells: [1] },
      { size: 1 / 3, cells: [1] },
      { size: 1 / 3, cells: [1] },
    ],
  },
  {
    id: "three-one-split",
    name: "3, one split",
    orientation: "columns",
    tracks: [
      { size: 0.375, cells: [1] },
      { size: 0.375, cells: [1] },
      { size: 0.25, cells: [0.5, 0.5] },
    ],
  },
  {
    id: "lead-two",
    name: "Lead + 2",
    orientation: "columns",
    tracks: [
      { size: 0.6, cells: [1] },
      { size: 0.4, cells: [0.5, 0.5] },
    ],
  },
  {
    id: "lead-three",
    name: "Lead + 3",
    orientation: "columns",
    tracks: [
      { size: 0.6, cells: [1] },
      { size: 0.4, cells: [1 / 3, 1 / 3, 1 / 3] },
    ],
  },
  {
    id: "two-by-two",
    name: "2 × 2",
    orientation: "columns",
    tracks: [
      { size: 0.5, cells: [0.5, 0.5] },
      { size: 0.5, cells: [0.5, 0.5] },
    ],
  },
  {
    id: "banner-three",
    name: "Banner + 3",
    orientation: "rows",
    tracks: [
      { size: 0.6, cells: [1] },
      { size: 0.4, cells: [1 / 3, 1 / 3, 1 / 3] },
    ],
  },
  {
    id: "four-across",
    name: "4 across",
    orientation: "columns",
    tracks: [
      { size: 0.25, cells: [1] },
      { size: 0.25, cells: [1] },
      { size: 0.25, cells: [1] },
      { size: 0.25, cells: [1] },
    ],
  },
  {
    id: "pair",
    name: "Pair",
    orientation: "columns",
    tracks: [
      { size: 0.5, cells: [1] },
      { size: 0.5, cells: [1] },
    ],
  },
];

/*
  Every image in reading order: track by track, cell by cell.
*/
export function listGridImages(grid: ImageGrid): Array<GridImage | null> {
  return grid.tracks.flatMap((track) => track.cells.map((cell) => cell.image));
}

/*
  Builds a preset, filling its cells in reading order from `images` (the
  images of the grid being replaced, so switching layout keeps the photos).
  Extra images are dropped; missing ones leave empty cells.
*/
export function buildGridFromPreset(
  preset: GridPreset,
  images: ReadonlyArray<GridImage | null> = [],
): ImageGrid {
  const queue = images.filter((image): image is GridImage => image !== null);
  return {
    orientation: preset.orientation,
    tracks: preset.tracks.map((track) => ({
      id: createGridId("t"),
      size: track.size,
      cells: track.cells.map((size) => ({ id: createGridId("c"), size, image: queue.shift() ?? null })),
    })),
  };
}

export function findPresetById(id: string): GridPreset | undefined {
  return GRID_PRESETS.find((preset) => preset.id === id);
}

/*
  The preset a grid still matches (same orientation, cell counts and sizes),
  or null once it has been resized, split, merged or rotated off-preset.
*/
export function matchGridPreset(grid: ImageGrid): GridPreset | null {
  const isClose = (a: number, b: number) => Math.abs(a - b) < 0.005;
  return (
    GRID_PRESETS.find(
      (preset) =>
        preset.orientation === grid.orientation &&
        preset.tracks.length === grid.tracks.length &&
        preset.tracks.every((track, trackIndex) => {
          const gridTrack = grid.tracks[trackIndex]!;
          return (
            isClose(track.size, gridTrack.size) &&
            track.cells.length === gridTrack.cells.length &&
            track.cells.every((size, cellIndex) => isClose(size, gridTrack.cells[cellIndex]!.size))
          );
        }),
    ) ?? null
  );
}

/* ------------------------------------------------------------------ */
/* Cell edits                                                          */
/* ------------------------------------------------------------------ */

function mapCell({
  grid,
  address,
  change,
}: {
  grid: ImageGrid;
  address: GridCellAddress;
  change: (cell: GridCell) => GridCell;
}): ImageGrid {
  return {
    ...grid,
    tracks: grid.tracks.map((track, trackIndex) =>
      trackIndex !== address.trackIndex
        ? track
        : {
            ...track,
            cells: track.cells.map((cell, cellIndex) => (cellIndex === address.cellIndex ? change(cell) : cell)),
          },
    ),
  };
}

export function getCell(grid: ImageGrid, address: GridCellAddress): GridCell | null {
  return grid.tracks[address.trackIndex]?.cells[address.cellIndex] ?? null;
}

export function setCellImage({
  grid,
  address,
  image,
}: {
  grid: ImageGrid;
  address: GridCellAddress;
  image: GridImage | null;
}): ImageGrid {
  return mapCell({ grid, address, change: (cell) => ({ ...cell, image }) });
}

/*
  Swaps two cells' images. The cells keep their sizes: a swap moves photos,
  never the layout.
*/
export function swapCellImages({
  grid,
  from,
  to,
}: {
  grid: ImageGrid;
  from: GridCellAddress;
  to: GridCellAddress;
}): ImageGrid {
  const fromCell = getCell(grid, from);
  const toCell = getCell(grid, to);
  if (fromCell === null || toCell === null) {
    return grid;
  }
  return setCellImage({ grid: setCellImage({ grid, address: from, image: toCell.image }), address: to, image: fromCell.image });
}

export function canSplitCell(grid: ImageGrid, address: GridCellAddress): boolean {
  const track = grid.tracks[address.trackIndex];
  return track !== undefined && track.cells.length < MAX_CELLS_PER_TRACK;
}

/*
  Splits a cell exactly in half along its track: the cell keeps its image
  in the first half and the new half takes `image` (or stays empty).
*/
export function splitCell({
  grid,
  address,
  image = null,
}: {
  grid: ImageGrid;
  address: GridCellAddress;
  image?: GridImage | null;
}): ImageGrid {
  if (!canSplitCell(grid, address)) {
    return grid;
  }
  return {
    ...grid,
    tracks: grid.tracks.map((track, trackIndex) => {
      if (trackIndex !== address.trackIndex) {
        return track;
      }
      const cells = track.cells.slice();
      const cell = cells[address.cellIndex]!;
      const half = cell.size / 2;
      cells.splice(address.cellIndex, 1, { ...cell, size: half }, { id: createGridId("c"), size: half, image });
      return { ...track, cells };
    }),
  };
}

export function canMergeCell(grid: ImageGrid, address: GridCellAddress): boolean {
  const track = grid.tracks[address.trackIndex];
  return track !== undefined && track.cells.length > 1;
}

/*
  Merges a cell with its neighbour (the next one, or the previous one when
  it is last). The merged cell keeps THIS cell's image and both sizes.
*/
export function mergeCell(grid: ImageGrid, address: GridCellAddress): ImageGrid {
  if (!canMergeCell(grid, address)) {
    return grid;
  }
  return {
    ...grid,
    tracks: grid.tracks.map((track, trackIndex) => {
      if (trackIndex !== address.trackIndex) {
        return track;
      }
      const cells = track.cells.slice();
      const neighbourIndex = address.cellIndex + 1 < cells.length ? address.cellIndex + 1 : address.cellIndex - 1;
      const cell = cells[address.cellIndex]!;
      const neighbour = cells[neighbourIndex]!;
      cells[address.cellIndex] = { ...cell, size: cell.size + neighbour.size };
      cells.splice(neighbourIndex, 1);
      return { ...track, cells };
    }),
  };
}

/*
  Where a merged cell ends up: the lower of the two indexes.
*/
export function addressAfterMerge(grid: ImageGrid, address: GridCellAddress): GridCellAddress {
  const track = grid.tracks[address.trackIndex];
  if (track === undefined || track.cells.length < 2) {
    return address;
  }
  const isLast = address.cellIndex === track.cells.length - 1;
  return { trackIndex: address.trackIndex, cellIndex: isLast ? address.cellIndex - 1 : address.cellIndex };
}

/* ------------------------------------------------------------------ */
/* Resizing                                                            */
/* ------------------------------------------------------------------ */

/*
  Moves the boundary after sizes[index] by `delta` (a fraction of the whole
  line), trading size with sizes[index + 1] only. Neither may drop below
  `minShare`. Returns a new array.
*/
export function moveBoundary({
  sizes,
  index,
  delta,
  minShare,
}: {
  sizes: readonly number[];
  index: number;
  delta: number;
  minShare: number;
}): number[] {
  const next = sizes.slice();
  if (index < 0 || index >= sizes.length - 1) {
    return next;
  }
  const total = sizes[index]! + sizes[index + 1]!;
  const lowest = Math.min(minShare, total / 2);
  const first = Math.min(total - lowest, Math.max(lowest, sizes[index]! + delta));
  next[index] = first;
  next[index + 1] = total - first;
  return next;
}

export function resizeTracks({
  grid,
  boundaryIndex,
  delta,
  minShare,
}: {
  grid: ImageGrid;
  boundaryIndex: number;
  delta: number;
  minShare: number;
}): ImageGrid {
  const sizes = moveBoundary({ sizes: grid.tracks.map((track) => track.size), index: boundaryIndex, delta, minShare });
  return { ...grid, tracks: grid.tracks.map((track, index) => ({ ...track, size: sizes[index]! })) };
}

export function resizeCells({
  grid,
  trackIndex,
  boundaryIndex,
  delta,
  minShare,
}: {
  grid: ImageGrid;
  trackIndex: number;
  boundaryIndex: number;
  delta: number;
  minShare: number;
}): ImageGrid {
  return {
    ...grid,
    tracks: grid.tracks.map((track, index) => {
      if (index !== trackIndex) {
        return track;
      }
      const sizes = moveBoundary({ sizes: track.cells.map((cell) => cell.size), index: boundaryIndex, delta, minShare });
      return { ...track, cells: track.cells.map((cell, cellIndex) => ({ ...cell, size: sizes[cellIndex]! })) };
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Arranging: rotate, flip, shuffle, randomize                         */
/* ------------------------------------------------------------------ */

function reversed<T>(items: readonly T[]): T[] {
  return items.slice().reverse();
}

/*
  A quarter turn clockwise, sizes and photos carried along.

  Columns → rows: the left column becomes the top row, and a column's top
  cell ends up at its row's right end. Rows → columns: the top row becomes
  the right column, and a row's left cell ends up at its column's top. Four
  turns give back the grid you started with.
*/
export function rotateGridClockwise(grid: ImageGrid): ImageGrid {
  if (grid.orientation === "columns") {
    return {
      orientation: "rows",
      tracks: grid.tracks.map((track) => ({ ...track, cells: reversed(track.cells) })),
    };
  }
  return { orientation: "columns", tracks: reversed(grid.tracks) };
}

/*
  Mirror left to right.
*/
export function flipGridHorizontal(grid: ImageGrid): ImageGrid {
  if (grid.orientation === "columns") {
    return { ...grid, tracks: reversed(grid.tracks) };
  }
  return { ...grid, tracks: grid.tracks.map((track) => ({ ...track, cells: reversed(track.cells) })) };
}

/*
  Mirror top to bottom.
*/
export function flipGridVertical(grid: ImageGrid): ImageGrid {
  if (grid.orientation === "rows") {
    return { ...grid, tracks: reversed(grid.tracks) };
  }
  return { ...grid, tracks: grid.tracks.map((track) => ({ ...track, cells: reversed(track.cells) })) };
}

/*
  Random shares for `count` pieces of one line, each within
  [SHUFFLE_MIN_SHARE, SHUFFLE_MAX_SHARE] and on 5% steps, adding up to 1.
  One piece needs no shuffling.
*/
export function randomShares(count: number, random: RandomSource): number[] {
  if (count <= 1) {
    return [1];
  }
  const minShare = Math.min(SHUFFLE_MIN_SHARE, 1 / count);
  const steps = Math.round(1 / SHUFFLE_STEP);
  const minSteps = Math.round(minShare / SHUFFLE_STEP);
  const maxSteps = Math.round(SHUFFLE_MAX_SHARE / SHUFFLE_STEP);
  /*
    Hand out the spare steps one at a time to random pieces that still
    have room, so every piece stays within bounds by construction.
  */
  const shares = new Array<number>(count).fill(minSteps);
  let spare = steps - minSteps * count;
  while (spare > 0) {
    const open = shares.map((share, index) => (share < maxSteps ? index : -1)).filter((index) => index >= 0);
    const pick = open[Math.min(open.length - 1, Math.floor(random() * open.length))]!;
    shares[pick] = shares[pick]! + 1;
    spare -= 1;
  }
  return shares.map((share) => share / steps);
}

function sameShares(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => Math.abs(value - b[index]!) < 0.001);
}

/*
  New proportions for the grid in place: every track and every split gets
  random shares within the shuffle bounds. Photos and structure stay. Tries
  a few times to land somewhere visibly different from where it started.
*/
export function shuffleGrid(grid: ImageGrid, random: RandomSource = Math.random): ImageGrid {
  const before = [grid.tracks.map((track) => track.size), ...grid.tracks.map((track) => track.cells.map((cell) => cell.size))];
  let next = grid;
  for (let attempt = 0; attempt < 6; attempt++) {
    const trackShares = randomShares(grid.tracks.length, random);
    next = {
      ...grid,
      tracks: grid.tracks.map((track, trackIndex) => {
        const cellShares = randomShares(track.cells.length, random);
        return {
          ...track,
          size: trackShares[trackIndex]!,
          cells: track.cells.map((cell, cellIndex) => ({ ...cell, size: cellShares[cellIndex]! })),
        };
      }),
    };
    const after = [next.tracks.map((track) => track.size), ...next.tracks.map((track) => track.cells.map((cell) => cell.size))];
    if (!before.every((shares, index) => sameShares(shares, after[index]!))) {
      break;
    }
  }
  return next;
}

/*
  A different preset, picked at random, with the current photos carried
  over in reading order.
*/
export function randomizeLayout({
  grid,
  images = listGridImages(grid),
  random = Math.random,
}: {
  grid: ImageGrid;
  images?: ReadonlyArray<GridImage | null>;
  random?: RandomSource;
}): { grid: ImageGrid; preset: GridPreset } {
  const current = matchGridPreset(grid);
  const options = GRID_PRESETS.filter((preset) => preset.id !== current?.id);
  const preset = options[Math.min(options.length - 1, Math.floor(random() * options.length))]!;
  return { grid: buildGridFromPreset(preset, images), preset };
}

/*
  Photos for a new layout: the grid's own, in reading order, then the ones
  it dropped earlier, so moving to a smaller layout and back again gets every
  photo back instead of leaving empty cells.
*/
export function rememberGridImages({
  grid,
  remembered,
}: {
  grid: ImageGrid;
  remembered: ReadonlyArray<GridImage>;
}): GridImage[] {
  const current = listGridImages(grid).filter((image): image is GridImage => image !== null);
  const urls = new Set(current.map((image) => image.url));
  return [...current, ...remembered.filter((image) => !urls.has(image.url))];
}

export function countCells(grid: ImageGrid): number {
  return grid.tracks.reduce((total, track) => total + track.cells.length, 0);
}

/*
  Grids saved as images are named with this prefix, so the studio can leave
  them out when it fills a new grid with recent photos.
*/
export const GRID_IMAGE_ASSET_PREFIX = "Image grid";

export function isGridImageAssetName(name: string): boolean {
  return name.startsWith(`${GRID_IMAGE_ASSET_PREFIX},`);
}
