import type { DividerSpec } from "@flock/email-sdk";
import { getColorDistance, measureSeam, type RawPicture, type Rgb, type ShapedSeam } from "./seams";

/*
  Where one section of a designed email ends and the next begins, read off
  the picture's own pixels. Designed emails change background at a section's
  edge, so the outermost columns of the picture jump to a new color there.
  No model is involved: the same picture always splits the same way.
*/

export interface PictureBand {
  /*
    First row and height, in pixels of the picture handed in.
  */
  top: number;
  height: number;
  /*
    The shaped edge under this band, when Flock can draw it.
  */
  dividerBelow?: DividerSpec;
  /*
    True for a strip that is only a shaped edge no divider matches.
  */
  isEdge?: boolean;
}

const EMAIL_WIDTH_PX = 600;
const EDGE_PX = 4;
/*
  In email pixels (at 600 wide).
*/
const MIN_BAND_PX = 72;
const MAX_SHAPE_DEPTH_PX = 120;
/*
  Two shades this close are one background with a shape on it.
*/
const MIN_SHAPED_CONTRAST = 36;
const MAX_BAND_PX = 760;
const JUMP_WINDOW_PX = 4;
/*
  A steep or compressed edge takes a few more rows to finish changing.
*/
const STEP_WINDOW_PX = 8;
/*
  A flat background keeps its color this long, within this much noise.
*/
const FLAT_RUN_PX = 14;
const MAX_FLAT_NOISE = 10;
/*
  Share of the width that changes at once where a photo meets a photo.
*/
const MIN_CHANGED_SHARE = 0.7;
/*
  How far a side's color must move (largest channel, of 255) to count.
*/
const MIN_JUMP = 18;
export const MAX_BANDS = 14;

function getEdgeColors(picture: RawPicture, side: "left" | "right"): Rgb[] {
  const { data, width, height, channels } = picture;
  const start = side === "left" ? 0 : Math.max(0, width - EDGE_PX);
  const end = Math.min(width, start + EDGE_PX);
  const rows: Rgb[] = [];
  for (let y = 0; y < height; y += 1) {
    const sum: [number, number, number] = [0, 0, 0];
    for (let x = start; x < end; x += 1) {
      const offset = (y * width + x) * channels;
      sum[0] += data[offset]!;
      sum[1] += data[offset + 1]!;
      sum[2] += data[offset + 2]!;
    }
    rows.push([sum[0] / (end - start), sum[1] / (end - start), sum[2] / (end - start)]);
  }
  return rows;
}

/*
  A row all one color: safe to cut through, no word or photo is there.
*/
function getIsQuietRow(picture: RawPicture, y: number): boolean {
  const { data, width, channels } = picture;
  const first = y * width * channels;
  for (let x = 8; x < width; x += 8) {
    const offset = first + x * channels;
    for (let channel = 0; channel < 3; channel += 1) {
      if (Math.abs(data[offset + channel]! - data[first + channel]!) > 10) {
        return false;
      }
    }
  }
  return true;
}

function getIsFlat({ rows, from, to }: { rows: readonly Rgb[]; from: number; to: number }): boolean {
  if (from < 0 || to > rows.length) {
    return false;
  }
  for (let y = from + 1; y < to; y += 1) {
    if (getColorDistance(rows[from]!, rows[y]!) > MAX_FLAT_NOISE) {
      return false;
    }
  }
  return true;
}

function getChangedShare({ picture, above, below }: { picture: RawPicture; above: number; below: number }): number {
  const { data, width, channels } = picture;
  let changed = 0;
  let total = 0;
  for (let x = 0; x < width; x += 6) {
    const [a, b] = [(above * width + x) * channels, (below * width + x) * channels];
    total += 1;
    changed += [0, 1, 2].some((channel) => Math.abs(data[a + channel]! - data[b + channel]!) >= MIN_JUMP) ? 1 : 0;
  }
  return changed / total;
}

/*
  Rows where a new section starts, strongest first within a minimum band.
*/
function findJumps({ picture, scale, sides, taken }: { picture: RawPicture; scale: number; sides: readonly Rgb[][]; taken: readonly ShapedSeam[] }): number[] {
  const window = Math.max(1, Math.round(JUMP_WINDOW_PX * scale));
  const minBand = MIN_BAND_PX * scale;
  const candidates: { y: number; strength: number }[] = [];
  for (let y = window; y < picture.height - window; y += 1) {
    const [left, right] = sides.map((rows) => getColorDistance(rows[y - 1]!, rows[Math.min(picture.height - 1, y + window - 1)]!)) as [number, number];
    /*
      Both sides: a photo or shape touching one edge is not a new section.
    */
    const strength = Math.min(left, right);
    if (strength < MIN_JUMP) {
      continue;
    }
    /*
      Texture in a photo jumps too. A real edge has a flat background on one
      of its sides, or changes nearly the whole row at once.
    */
    const run = Math.round(FLAT_RUN_PX * scale);
    const isFlatAbove = sides.every((rows) => getIsFlat({ rows, from: y - run, to: y }));
    const isFlatBelow = sides.every((rows) => getIsFlat({ rows, from: y + window, to: y + window + run }));
    if (isFlatAbove || isFlatBelow || getChangedShare({ picture, above: y - 1, below: y + window - 1 }) >= MIN_CHANGED_SHARE) {
      candidates.push({ y, strength });
    }
  }
  candidates.sort((a, b) => b.strength - a.strength || b.y - a.y);
  const jumps: number[] = [];
  for (const { y } of candidates) {
    const isFarEnough = [0, picture.height, ...jumps, ...taken.flatMap(({ top, bottom }) => [top, bottom])].every((other) => Math.abs(other - y) >= minBand);
    if (isFarEnough) {
      jumps.push(y);
    }
  }
  return jumps.sort((a, b) => a - b);
}

/*
  Where a flat color meets another down one side of the picture.
*/
function findFlatSteps({ rows, run, window }: { rows: readonly Rgb[]; run: number; window: number }): number[] {
  const steps: number[] = [];
  for (let y = run; y < rows.length - run - window; y += 1) {
    if (
      getColorDistance(rows[y - 1]!, rows[y + window]!) >= MIN_SHAPED_CONTRAST &&
      getIsFlat({ rows, from: y - run, to: y }) &&
      getIsFlat({ rows, from: y + window, to: y + window + run })
    ) {
      steps.push(y);
      y += run;
    }
  }
  return steps;
}

/*
  Curves, waves and slants between two flat colors. The two sides may meet
  the edge at different heights, so each side's steps are paired up.
*/
function findShapedSeams({ picture, scale, sides }: { picture: RawPicture; scale: number; sides: readonly Rgb[][] }): ShapedSeam[] {
  const run = Math.round(FLAT_RUN_PX * scale);
  const window = Math.max(1, Math.round(STEP_WINDOW_PX * scale));
  const reach = Math.round(MAX_SHAPE_DEPTH_PX * scale);
  const [left, right] = sides as [Rgb[], Rgb[]];
  const rightSteps = findFlatSteps({ rows: right, run, window });
  const seams: ShapedSeam[] = [];
  for (const y of findFlatSteps({ rows: left, run, window })) {
    const [above, below] = [left[y - run]!, left[y + window + run - 1]!];
    const match = rightSteps.find(
      (other) =>
        Math.abs(other - y) <= reach && getColorDistance(right[other - run]!, above) <= MAX_FLAT_NOISE * 2 && getColorDistance(right[other + window + run - 1]!, below) <= MAX_FLAT_NOISE * 2,
    );
    const seam = match === undefined ? null : measureSeam({ picture, near: Math.round((y + match) / 2), reach, above, below });
    const isClear = seam !== null && seam.top > 0 && seams.every((other) => other.bottom < seam.top);
    if (seam !== null && isClear) {
      seams.push(seam);
    }
  }
  return seams;
}

const MAX_RAGGED_PX = 18;

/*
  A torn edge ends lower in some places than at the sides. The section above
  then keeps all of it.
*/
function skipRaggedEdge({ picture, y, reach }: { picture: RawPicture; y: number; reach: number }): number {
  for (let row = y; row <= Math.min(picture.height - 1, y + reach); row += 1) {
    if (getIsQuietRow(picture, row)) {
      return row;
    }
  }
  return y;
}

/*
  A long section is read in pieces, cut where nothing is drawn. With no
  empty row to cut at it stays whole.
*/
function findQuietCut({ picture, top, bottom, minBand }: { picture: RawPicture; top: number; bottom: number; minBand: number }): number | null {
  const middle = (top + bottom) / 2;
  const runs: { from: number; to: number }[] = [];
  for (let y = Math.ceil(top + minBand); y <= bottom - minBand; y += 1) {
    if (!getIsQuietRow(picture, y)) continue;
    const last = runs.at(-1);
    if (last?.to === y - 1) last.to = y;
    else runs.push({ from: y, to: y });
  }
  /*
    The room between two lines of a paragraph is quiet too, so taller gaps
    win over ones closer to the middle.
  */
  const getScore = ({ from, to }: { from: number; to: number }) => (to - from) / picture.width - (Math.abs((from + to) / 2 - middle) / (bottom - top)) * MIDDLE_WEIGHT;
  const best = [...runs].sort((a, b) => getScore(b) - getScore(a))[0];
  return best === undefined ? null : Math.round((best.from + best.to) / 2);
}

const MIDDLE_WEIGHT = 0.1;

export function findPictureBands(picture: RawPicture): PictureBand[] {
  const scale = picture.width / EMAIL_WIDTH_PX;
  const sides = [getEdgeColors(picture, "left"), getEdgeColors(picture, "right")];
  const shaped = findShapedSeams({ picture, scale, sides });
  const edges: { top: number; bottom: number; spec?: DividerSpec | null }[] = [
    ...shaped,
    ...findJumps({ picture, scale, sides, taken: shaped })
      .map((y) => skipRaggedEdge({ picture, y, reach: Math.round(MAX_RAGGED_PX * scale) }))
      .map((y) => ({ top: y, bottom: y })),
  ].sort((a, b) => a.top - b.top);
  const queue = [...edges, { top: picture.height, bottom: picture.height }].flatMap((edge, index) => {
    const band = { top: edges[index - 1]?.bottom ?? 0, bottom: edge.top };
    const spec = "spec" in edge ? edge.spec : undefined;
    if (spec === undefined) {
      return [band];
    }
    return spec === null ? [band, { top: edge.top, bottom: edge.bottom, isEdge: true }] : [{ ...band, dividerBelow: spec }];
  });
  const bands: PictureBand[] = [];
  while (queue.length > 0) {
    const { top, bottom, ...rest }: { top: number; bottom: number; dividerBelow?: DividerSpec; isEdge?: boolean } = queue.shift()!;
    const isRoomLeft = bands.length + queue.length + 2 <= MAX_BANDS;
    const cut = bottom - top > MAX_BAND_PX * scale && isRoomLeft ? findQuietCut({ picture, top, bottom, minBand: MIN_BAND_PX * scale }) : null;
    if (cut === null) {
      bands.push({ top, height: bottom - top, ...rest });
    } else {
      queue.unshift({ top, bottom: cut }, { top: cut, bottom, ...rest });
    }
  }
  return limitBands(bands);
}

/*
  Join the shortest neighbors until the email fits the limit.
*/
function limitBands(bands: PictureBand[]): PictureBand[] {
  const kept = [...bands];
  while (kept.length > MAX_BANDS) {
    let shortest = 0;
    const getJoinedHeight = (index: number) => kept[index + 1]!.top + kept[index + 1]!.height - kept[index]!.top;
    for (let index = 1; index < kept.length - 1; index += 1) {
      if (getJoinedHeight(index) < getJoinedHeight(shortest)) {
        shortest = index;
      }
    }
    kept.splice(shortest, 2, { ...kept[shortest + 1]!, top: kept[shortest]!.top, height: getJoinedHeight(shortest) });
  }
  return kept;
}
