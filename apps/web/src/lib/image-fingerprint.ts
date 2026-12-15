/*
  A tiny visual fingerprint for telling photos apart without a model.

  Two signals, both computed from the image squashed to a 36 x 32 thumbnail
  (any caller that can produce RGBA pixels can make one: a browser canvas in
  the studio, sharp on a server):

  - colorGrid: the average color of a 4 x 4 grid of cells. Two photos with the
    same palette laid out the same way (three bowls of beans shot from the
    same angle under the same light) land close together even when every
    individual bean differs.
  - dHash: a 64 bit difference hash of a 9 x 8 grayscale grid. Near zero
    distance means the same picture, resized, recompressed or lightly cropped.

  opaqueFraction records how much of the image is not transparent: a logo
  mark on a transparent background is mostly empty, a photo is fully opaque.

  Distances are calibrated against the demo brands' photos and against crops,
  flips and recompressions of them (see image-fingerprint.test.ts).
*/

export const FINGERPRINT_SAMPLE_WIDTH = 36;
export const FINGERPRINT_SAMPLE_HEIGHT = 32;

const COLOR_GRID_SIZE = 4;
const HASH_COLUMNS = 9;
const HASH_ROWS = 8;

export interface ImageFingerprint {
  /*
    16 hex digits: 64 bits of horizontal brightness gradients.
  */
  dHash: string;
  /*
    16 cells, row by row, of [r, g, b] in 0 to 255 (transparent pixels read
    as white, the way an email shows them).
  */
  colorGrid: readonly number[];
  /*
    0 to 1: the share of pixels that are mostly opaque.
  */
  opaqueFraction: number;
  /*
    The average color of the pixels that stand out from the image's border
    (the product on a studio backdrop), and their share of the image. Two
    different shoes shot on the same backdrop share a color grid but not a
    subject color.
  */
  subjectColor: readonly [number, number, number];
  subjectCoverage: number;
}

/*
  The same picture: hash bits that differ, the mean color gap per cell and
  the subject color gap stay under these for a resize, a recompression, a
  10% crop or a 10% brightness shift. Two different shoes on one studio
  backdrop pass the first two and fail the third (measured: 33).
*/
export const SAME_SHOT_MAX_HASH_DISTANCE = 12;
export const SAME_SHOT_MAX_COLOR_DISTANCE = 28;
export const SAME_SHOT_MAX_SUBJECT_DISTANCE = 22;

/*
  Near-identical shots: the same palette in the same places, or the same
  subject color with a similar structure (a tighter crop of one scene).
  Different photos of the demo brands sit at 35 and above on the grid.
*/
export const LOOKALIKE_MAX_COLOR_DISTANCE = 30;
export const LOOKALIKE_MAX_HASH_DISTANCE = 20;
export const LOOKALIKE_MAX_SUBJECT_DISTANCE = 20;

/*
  Below this share of opaque pixels an image is a cut-out mark, not a photo.
*/
export const CUTOUT_MAX_OPAQUE_FRACTION = 0.9;

interface CellAverage {
  r: number;
  g: number;
  b: number;
  opaque: number;
}

function averageCell({
  rgba,
  width,
  x0,
  x1,
  y0,
  y1,
}: {
  rgba: ArrayLike<number>;
  width: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}): CellAverage {
  let r = 0;
  let g = 0;
  let b = 0;
  let opaque = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const offset = (y * width + x) * 4;
      const alpha = (rgba[offset + 3] ?? 255) / 255;
      /*
        Composite on white: a transparent logo shows the email's white
        background, not black.
      */
      r += (rgba[offset] ?? 0) * alpha + 255 * (1 - alpha);
      g += (rgba[offset + 1] ?? 0) * alpha + 255 * (1 - alpha);
      b += (rgba[offset + 2] ?? 0) * alpha + 255 * (1 - alpha);
      if (alpha >= 0.5) opaque += 1;
      count += 1;
    }
  }
  const divisor = Math.max(count, 1);
  return { r: r / divisor, g: g / divisor, b: b / divisor, opaque: opaque / divisor };
}

function sampleGrid({
  rgba,
  width,
  height,
  columns,
  rows,
}: {
  rgba: ArrayLike<number>;
  width: number;
  height: number;
  columns: number;
  rows: number;
}): CellAverage[] {
  const cells: CellAverage[] = [];
  for (let row = 0; row < rows; row += 1) {
    const y0 = Math.floor((row * height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((row + 1) * height) / rows));
    for (let column = 0; column < columns; column += 1) {
      const x0 = Math.floor((column * width) / columns);
      const x1 = Math.max(x0 + 1, Math.floor(((column + 1) * width) / columns));
      cells.push(averageCell({ rgba, width, x0, x1, y0, y1 }));
    }
  }
  return cells;
}

function luminance(cell: CellAverage): number {
  return 0.299 * cell.r + 0.587 * cell.g + 0.114 * cell.b;
}

/*
  Fingerprint an RGBA pixel buffer (4 bytes per pixel, row by row). Any size
  works; FINGERPRINT_SAMPLE_WIDTH x FINGERPRINT_SAMPLE_HEIGHT divides evenly
  into both grids.
*/
export function computeImageFingerprint({
  rgba,
  width,
  height,
}: {
  rgba: ArrayLike<number>;
  width: number;
  height: number;
}): ImageFingerprint {
  const colorCells = sampleGrid({ rgba, width, height, columns: COLOR_GRID_SIZE, rows: COLOR_GRID_SIZE });
  const hashCells = sampleGrid({ rgba, width, height, columns: HASH_COLUMNS, rows: HASH_ROWS });
  let dHash = "";
  for (let row = 0; row < HASH_ROWS; row += 1) {
    let byte = 0;
    for (let column = 0; column < HASH_COLUMNS - 1; column += 1) {
      const left = luminance(hashCells[row * HASH_COLUMNS + column]!);
      const right = luminance(hashCells[row * HASH_COLUMNS + column + 1]!);
      byte = (byte << 1) | (left > right ? 1 : 0);
    }
    dHash += byte.toString(16).padStart(2, "0");
  }
  const whole = averageCell({ rgba, width, x0: 0, x1: width, y0: 0, y1: height });
  const subject = measureSubject({ rgba, width, height, fallback: whole });
  return {
    dHash,
    colorGrid: colorCells.flatMap((cell) => [Math.round(cell.r), Math.round(cell.g), Math.round(cell.b)]),
    opaqueFraction: whole.opaque,
    subjectColor: subject.color,
    subjectCoverage: subject.coverage,
  };
}

/*
  How far a pixel must sit from the border color to count as subject.
*/
const SUBJECT_MIN_DISTANCE = 48;

function compositePixel(rgba: ArrayLike<number>, index: number): [number, number, number] {
  const offset = index * 4;
  const alpha = (rgba[offset + 3] ?? 255) / 255;
  return [
    (rgba[offset] ?? 0) * alpha + 255 * (1 - alpha),
    (rgba[offset + 1] ?? 0) * alpha + 255 * (1 - alpha),
    (rgba[offset + 2] ?? 0) * alpha + 255 * (1 - alpha),
  ];
}

function median(values: number[]): number {
  const sorted = values.slice().sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function measureSubject({
  rgba,
  width,
  height,
  fallback,
}: {
  rgba: ArrayLike<number>;
  width: number;
  height: number;
  fallback: CellAverage;
}): { color: [number, number, number]; coverage: number } {
  const border: [number, number, number][] = [];
  for (let x = 0; x < width; x += 1) {
    border.push(compositePixel(rgba, x), compositePixel(rgba, (height - 1) * width + x));
  }
  for (let y = 1; y < height - 1; y += 1) {
    border.push(compositePixel(rgba, y * width), compositePixel(rgba, y * width + width - 1));
  }
  const backdrop = [0, 1, 2].map((channel) => median(border.map((pixel) => pixel[channel]!)));
  const subjectPixels: [number, number, number][] = [];
  for (let index = 0; index < width * height; index += 1) {
    const pixel = compositePixel(rgba, index);
    const distance = Math.hypot(pixel[0] - backdrop[0]!, pixel[1] - backdrop[1]!, pixel[2] - backdrop[2]!);
    if (distance >= SUBJECT_MIN_DISTANCE) subjectPixels.push(pixel);
  }
  const coverage = subjectPixels.length / Math.max(width * height, 1);
  if (subjectPixels.length === 0) {
    return { color: [Math.round(fallback.r), Math.round(fallback.g), Math.round(fallback.b)], coverage };
  }
  const mean = [0, 1, 2].map((channel) =>
    Math.round(subjectPixels.reduce((total, pixel) => total + pixel[channel]!, 0) / subjectPixels.length),
  );
  return { color: [mean[0]!, mean[1]!, mean[2]!], coverage };
}

function popCount(value: number): number {
  let bits = value;
  let count = 0;
  while (bits !== 0) {
    count += bits & 1;
    bits >>>= 1;
  }
  return count;
}

/*
  Hash bits that differ, 0 to 64.
*/
export function hashDistance(a: ImageFingerprint, b: ImageFingerprint): number {
  let distance = 0;
  for (let index = 0; index < a.dHash.length; index += 2) {
    const left = Number.parseInt(a.dHash.slice(index, index + 2), 16);
    const right = Number.parseInt(b.dHash.slice(index, index + 2), 16);
    distance += popCount(left ^ right);
  }
  return distance;
}

/*
  Mean RGB distance between matching grid cells, 0 to about 441.
*/
export function colorDistance(a: ImageFingerprint, b: ImageFingerprint): number {
  const cells = Math.min(a.colorGrid.length, b.colorGrid.length) / 3;
  if (cells === 0) return Number.POSITIVE_INFINITY;
  let total = 0;
  for (let cell = 0; cell < cells; cell += 1) {
    const dr = a.colorGrid[cell * 3]! - b.colorGrid[cell * 3]!;
    const dg = a.colorGrid[cell * 3 + 1]! - b.colorGrid[cell * 3 + 1]!;
    const db = a.colorGrid[cell * 3 + 2]! - b.colorGrid[cell * 3 + 2]!;
    total += Math.sqrt(dr * dr + dg * dg + db * db);
  }
  return total / cells;
}

/*
  The same picture, give or take a resize, recompression or light crop.
*/
export function isSameShot(a: ImageFingerprint, b: ImageFingerprint): boolean {
  return (
    hashDistance(a, b) <= SAME_SHOT_MAX_HASH_DISTANCE &&
    colorDistance(a, b) <= SAME_SHOT_MAX_COLOR_DISTANCE &&
    subjectDistance(a, b) <= SAME_SHOT_MAX_SUBJECT_DISTANCE
  );
}

function subjectDistance(a: ImageFingerprint, b: ImageFingerprint): number {
  return Math.hypot(
    a.subjectColor[0] - b.subjectColor[0],
    a.subjectColor[1] - b.subjectColor[1],
    a.subjectColor[2] - b.subjectColor[2],
  );
}

/*
  Reads as the same picture next to it in one email: the same shot, or the
  same palette in the same places (same subject, angle and light).
*/
export function isLookalike(a: ImageFingerprint, b: ImageFingerprint): boolean {
  if (isSameShot(a, b) || colorDistance(a, b) <= LOOKALIKE_MAX_COLOR_DISTANCE) return true;
  return hashDistance(a, b) <= LOOKALIKE_MAX_HASH_DISTANCE && subjectDistance(a, b) <= LOOKALIKE_MAX_SUBJECT_DISTANCE;
}

/*
  A mostly transparent image: a cut-out logo mark or icon.
*/
export function isCutoutImage(fingerprint: ImageFingerprint): boolean {
  return fingerprint.opaqueFraction < CUTOUT_MAX_OPAQUE_FRACTION;
}

/*
  Size markers image CDNs put in a file name or query: `_600x`, `-1024x768`,
  `@2x`, `?width=800`. Stripped, two addresses of one photo at different
  sizes compare equal.
*/
const SIZE_SUFFIX = /(?:[_-]\d{2,5}x\d{0,5}|[_-]x\d{2,5}|@\dx)(?=\.[a-z0-9]+$|$)/i;
const SIZE_QUERY_KEYS: ReadonlySet<string> = new Set([
  "w",
  "h",
  "width",
  "height",
  "q",
  "quality",
  "fit",
  "crop",
  "auto",
  "fm",
  "format",
  "dpr",
  "v",
]);

/*
  One key per photo however it was sized: lowercased host and path, size
  markers and sizing query parameters removed. Other query parameters stay,
  since some hosts address different photos by query alone.
*/
export function canonicalImageKey(src: string): string {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return src.trim().toLowerCase();
  }
  const segments = url.pathname.split("/");
  const last = segments.pop() ?? "";
  segments.push(last.replace(SIZE_SUFFIX, ""));
  const kept = [...url.searchParams.entries()]
    .filter(([key]) => !SIZE_QUERY_KEYS.has(key.toLowerCase()))
    .sort(([left], [right]) => left.localeCompare(right));
  const query = kept.length === 0 ? "" : `?${new URLSearchParams(kept).toString()}`;
  return `${url.host.toLowerCase()}${segments.join("/").toLowerCase()}${query}`;
}
