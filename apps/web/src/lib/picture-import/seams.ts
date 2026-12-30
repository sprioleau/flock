import { buildDividerEdge, DEFAULT_DIVIDER_SPEC, DIVIDER_BASE_WIDTH, DIVIDER_DEPTH_RANGE, type DividerSpec } from "@flock/email-sdk";

/*
  The edge between two flat-colored sections, measured column by column and
  matched to the closest divider Flock can draw, so a curve or wave in the
  picture comes back as a divider that can still be edited.
*/

export type Rgb = readonly [number, number, number];

export interface RawPicture {
  data: Uint8Array;
  width: number;
  height: number;
  channels: number;
}

export interface ShapedSeam {
  /*
    The rows the edge moves through.
  */
  top: number;
  bottom: number;
  /*
    Null for an edge no divider matches: it is kept as a picture.
  */
  spec: DividerSpec | null;
}

const SAMPLE_COUNT = 100;
const MAX_COLOR_DISTANCE = 26;
/*
  Columns that must show the edge cleanly: a product standing across the
  seam means the edge is not Flock's to redraw.
*/
const MIN_CLEAN_SHARE = 0.92;
/*
  Mean distance from the drawn shape, as a share of its depth.
*/
const MAX_FIT_ERROR = 0.2;
const MIN_SHAPED_DEPTH_PX = 10;

export function getColorDistance(a: Rgb, b: Rgb): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

function getPixel({ picture, x, y }: { picture: RawPicture; x: number; y: number }): Rgb {
  const offset = (y * picture.width + x) * picture.channels;
  return [picture.data[offset]!, picture.data[offset + 1]!, picture.data[offset + 2]!];
}

export function toHexColor(color: Rgb): string {
  return `#${color.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

/*
  The row where one column turns from the color above to the color below,
  nearest to `near`.
*/
function findCrossing({ picture, x, near, reach, above, below }: { picture: RawPicture; x: number; near: number; reach: number; above: Rgb; below: Rgb }): number | null {
  const step = Math.max(4, Math.round(picture.width / 150));
  const isCrossing = (y: number) =>
    y - step >= 0 &&
    y + step < picture.height &&
    getColorDistance(getPixel({ picture, x, y: y - step }), above) <= MAX_COLOR_DISTANCE &&
    getColorDistance(getPixel({ picture, x, y: y + step }), below) <= MAX_COLOR_DISTANCE;
  /*
    Several rows around the true edge qualify: the middle one is the edge.
  */
  const getMiddle = (y: number) => {
    let [first, last] = [y, y];
    while (y - first < step * 2 && isCrossing(first - 1)) first -= 1;
    while (last - y < step * 2 && isCrossing(last + 1)) last += 1;
    return Math.round((first + last) / 2);
  };
  for (let offset = 0; offset <= reach; offset += 1) {
    if (isCrossing(near - offset)) return getMiddle(near - offset);
    if (isCrossing(near + offset)) return getMiddle(near + offset);
  }
  return null;
}

const CANDIDATES: Pick<DividerSpec, "shape" | "direction" | "count" | "roundness">[] = (["down", "up"] as const).flatMap((direction) => [
  { shape: "slant" as const, direction, count: 1 },
  ...[0, 50, 70, 80, 90, 100].map((roundness) => ({ shape: "curve" as const, direction, count: 1, ...(roundness === 0 ? {} : { roundness }) })),
  ...[1, 2, 3, 4, 6].map((count) => ({ shape: "wave" as const, direction, count })),
]);

function getFitError({ profile, spec }: { profile: readonly { fraction: number; level: number }[]; spec: DividerSpec }): number {
  const edge = buildDividerEdge(spec);
  const getY = (fraction: number) => {
    const x = fraction * DIVIDER_BASE_WIDTH;
    const index = Math.max(1, edge.findIndex((point) => point.x >= x));
    const [from, to] = [edge[index - 1]!, edge[index]!];
    return from.y + ((x - from.x) / Math.max(0.001, to.x - from.x)) * (to.y - from.y);
  };
  return profile.reduce((sum, { fraction, level }) => sum + Math.abs(getY(fraction) / spec.depth - level), 0) / profile.length;
}

export function measureSeam({ picture, near, reach, above, below }: { picture: RawPicture; near: number; reach: number; above: Rgb; below: Rgb }): ShapedSeam | null {
  const crossings: { fraction: number; y: number }[] = [];
  for (let sample = 0; sample < SAMPLE_COUNT; sample += 1) {
    const fraction = (sample + 0.5) / SAMPLE_COUNT;
    const y = findCrossing({ picture, x: Math.floor(fraction * picture.width), near, reach, above, below });
    if (y !== null) {
      crossings.push({ fraction, y });
    }
  }
  
  if (crossings.length < SAMPLE_COUNT * MIN_CLEAN_SHARE) {
    return null;
  }
  const top = Math.min(...crossings.map(({ y }) => y));
  const bottom = Math.max(...crossings.map(({ y }) => y)) + 1;
  const depth = Math.round((bottom - top) / (picture.width / DIVIDER_BASE_WIDTH));
  if (depth < MIN_SHAPED_DEPTH_PX || depth > DIVIDER_DEPTH_RANGE.max) {
    return null;
  }
  const profile = crossings.map(({ fraction, y }) => ({ fraction, level: (y - top) / Math.max(1, bottom - 1 - top) }));
  const colors = { topColor: toHexColor(above), bottomColor: toHexColor(below) };
  const fits = CANDIDATES.map((candidate) => {
    const spec: DividerSpec = { ...DEFAULT_DIVIDER_SPEC, ...candidate, depth, ...colors };
    return { spec, error: getFitError({ profile, spec }) };
  }).sort((a, b) => a.error - b.error);
  const best = fits[0]!;
  return { top, bottom, spec: best.error <= MAX_FIT_ERROR ? best.spec : null };
}
