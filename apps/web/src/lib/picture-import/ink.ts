import type { BandPixels } from "./tidy";

/*
  Finds the letters in a piece of a picture: their color, the color they sit
  on, how far they tilt and where each line runs. All of it is measured, so
  it holds for words the model boxed loosely.
*/

export type Rgb = [number, number, number];

/*
  In px of the picture.
*/
export interface PixelRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function toHexColor(color: Rgb): string {
  return `#${color.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

export function toRgb(hex: string): Rgb {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as Rgb;
}

export function readPixel({ pixels, x, y }: { pixels: BandPixels; x: number; y: number }): Rgb {
  const offset = (y * pixels.width + x) * pixels.channels;
  return [pixels.data[offset]!, pixels.data[offset + 1]!, pixels.data[offset + 2]!];
}

export function getColorDistance(a: Rgb, b: Rgb): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/*
  How far a color is on the way from the ground (0) to the ink (1).
*/
export function getInkShare({ color, ground, ink }: { color: Rgb; ground: Rgb; ink: Rgb }): number {
  const reach = Math.max(1, getColorDistance(ground, ink));
  let sum = 0;
  for (const channel of [0, 1, 2] as const) sum += (color[channel] - ground[channel]) * (ink[channel] - ground[channel]);
  return Math.min(1, Math.max(0, sum / reach ** 2));
}

export function clampRect({ rect, pixels }: { rect: PixelRect; pixels: BandPixels }): PixelRect {
  return {
    left: Math.max(0, Math.floor(rect.left)),
    top: Math.max(0, Math.floor(rect.top)),
    right: Math.min(pixels.width, Math.ceil(rect.right)),
    bottom: Math.min(pixels.height, Math.ceil(rect.bottom)),
  };
}

/*
  A box around a filled shape also shows what is behind it. The middle holds
  the words and nothing else.
*/
export function insetRect(rect: PixelRect): PixelRect {
  const inset = (rect.bottom - rect.top) * 0.18;
  return { left: rect.left + inset, top: rect.top + inset, right: rect.right - inset, bottom: rect.bottom - inset };
}

const COLOR_STEP = 16;

/*
  The most common color among some pixels, averaged over its close matches.
*/
export function getCommonColor({ colors, getWeight = () => 1 }: { colors: readonly Rgb[]; getWeight?: (color: Rgb) => number }): Rgb | null {
  const bins = new Map<number, { weight: number; count: number; sum: Rgb }>();
  for (const color of colors) {
    const key = Math.floor(color[0] / COLOR_STEP) * 256 + Math.floor(color[1] / COLOR_STEP) * 16 + Math.floor(color[2] / COLOR_STEP);
    const bin = bins.get(key) ?? { weight: 0, count: 0, sum: [0, 0, 0] as Rgb };
    bin.weight += getWeight(color);
    bin.count += 1;
    color.forEach((value, channel) => (bin.sum[channel]! += value));
    bins.set(key, bin);
  }
  const best = [...bins.values()].sort((a, b) => b.weight - a.weight)[0];
  return best === undefined ? null : (best.sum.map((sum) => sum / best.count) as Rgb);
}

export interface Ink {
  ground: Rgb;
  color: Rgb;
  points: { x: number; y: number }[];
}

/*
  Letters differ from what they sit on by at least this much.
*/
const MIN_INK_DISTANCE = 70;
/*
  Letters rarely cover more of their box than this.
*/
const MAX_INK_SHARE = 0.55;
const MIN_GROUND_SHARE = 0.2;
const MIN_RIM_SHARE = 0.7;
/*
  A glow around letters leaves little of the section's own color in the box.
*/
const MIN_KNOWN_SHARE = 0.05;

/*
  With the section's color known, heavy letters in a tight box can't be taken
  for the ground they sit on.
*/
export function findInk({ pixels, rect, behind = null }: { pixels: BandPixels; rect: PixelRect; behind?: string | null }): Ink | null {
  const { left, top, right, bottom } = clampRect({ rect, pixels });
  const found: { x: number; y: number; color: Rgb }[] = [];
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      found.push({ x, y, color: readPixel({ pixels, x, y }) });
    }
  }
  const common = getCommonColor({ colors: found.map(({ color }) => color) });
  if (common === null) {
    return null;
  }
  /*
    Heavy letters can cover more of a tight box than what is behind them. The
    rim of the box still shows which is which.
  */
  const edge = found.filter(({ x, y }) => x === left || y === top || x === right - 1 || y === bottom - 1);
  const rim = getCommonColor({ colors: edge.map(({ color }) => color) });
  const isRimGround = rim !== null && edge.filter(({ color }) => getColorDistance(color, rim) < MIN_INK_DISTANCE / 2).length > edge.length * MIN_RIM_SHARE && getColorDistance(rim, common) >= MIN_INK_DISTANCE && found.filter(({ color }) => getColorDistance(color, rim) < MIN_INK_DISTANCE / 2).length > found.length * MIN_GROUND_SHARE;
  const known = behind === null ? null : toRgb(behind);
  const near = known === null || getColorDistance(known, common) < MIN_INK_DISTANCE ? [] : found.filter(({ color }) => getColorDistance(color, known) < MIN_INK_DISTANCE / 2);
  const isKnownGround = near.length > found.length * MIN_KNOWN_SHARE;
  const ground = isKnownGround ? getCommonColor({ colors: near.map(({ color }) => color) })! : isRimGround ? rim : common;
  const other = found.filter(({ color }) => getColorDistance(color, ground) >= MIN_INK_DISTANCE);
  /*
    Soft letter edges are many shades, so far shades count for more.
  */
  const color = getCommonColor({ colors: other.map((one) => one.color), getWeight: (one) => getColorDistance(one, ground) });
  if (color === null) {
    return null;
  }
  const reach = getColorDistance(color, ground);
  const points = other.filter((one) => getColorDistance(one.color, color) < reach / 2);
  return points.length === 0 || points.length > found.length * (isKnownGround ? 1 - MIN_KNOWN_SHARE : MAX_INK_SHARE) ? null : { ground, color, points };
}

const MAX_SKEW_DEGREES = 14;

export function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/*
  Lines of type are sharpest along their own direction: their rows pile up
  there. Clockwise is positive, as in CSS.
*/
export function measureSkew(points: readonly { x: number; y: number }[]): { degrees: number; gain: number } {
  const getSharpness = (degrees: number) => {
    const [sin, cos] = [Math.sin(toRadians(degrees)), Math.cos(toRadians(degrees))];
    const rows = new Map<number, number>();
    for (const { x, y } of points) {
      const row = Math.round(y * cos - x * sin);
      rows.set(row, (rows.get(row) ?? 0) + 1);
    }
    let [sum, last] = [0, 0];
    for (const row of [...rows.keys()].sort((a, b) => a - b)) {
      const step = rows.get(row)! - (rows.get(row - 1) ?? 0);
      sum += step * step;
      last = rows.get(row)!;
    }
    return sum + last * last;
  };
  const level = getSharpness(0);
  const search = ({ from, to, step }: { from: number; to: number; step: number }) => {
    let best = { degrees: 0, sharpness: level };
    for (let degrees = from; degrees <= to + 1e-9; degrees += step) {
      const sharpness = getSharpness(degrees);
      if (sharpness > best.sharpness) best = { degrees, sharpness };
    }
    return best;
  };
  const rough = search({ from: -MAX_SKEW_DEGREES, to: MAX_SKEW_DEGREES, step: 0.5 });
  const fine = search({ from: rough.degrees - 0.5, to: rough.degrees + 0.5, step: 0.1 });
  return { degrees: Math.round(fine.degrees * 10) / 10, gain: level === 0 ? 1 : fine.sharpness / level };
}

/*
  A turned set of axes: u runs along the lines of type, v down across them.
*/
export interface Frame {
  degrees: number;
  center: { x: number; y: number };
}

export interface FramePoint {
  u: number;
  v: number;
}

export function toFrame({ frame, x, y }: { frame: Frame; x: number; y: number }): FramePoint {
  const [sin, cos] = [Math.sin(toRadians(frame.degrees)), Math.cos(toRadians(frame.degrees))];
  const [dx, dy] = [x - frame.center.x, y - frame.center.y];
  return { u: dx * cos + dy * sin, v: dy * cos - dx * sin };
}

export function fromFrame({ frame, u, v }: { frame: Frame } & FramePoint): { x: number; y: number } {
  const [sin, cos] = [Math.sin(toRadians(frame.degrees)), Math.cos(toRadians(frame.degrees))];
  return { x: frame.center.x + u * cos - v * sin, y: frame.center.y + u * sin + v * cos };
}

export interface InkLine {
  left: number;
  right: number;
  /*
    The feet of the letters, and the top of the small ones.
  */
  baseline: number;
  middle: number;
  /*
    Ink per px of length, which is how bold lines tell themselves apart.
  */
  density: number;
  /*
    How tall the small letters are, or the capitals when there are no others.
  */
  height: number;
}

const CORE_SHARE = 0.45;
const MIN_LINE_SPAN = 0.3;

/*
  Rows through the small letters hold far more ink for their length than rows
  of only tails and tall strokes. Each such run is one line, and it ends on
  the baseline.
*/
export function findInkLines({ points, size }: { points: readonly FramePoint[]; size: number }): InkLine[] {
  const rows = new Map<number, { count: number; left: number; right: number }>();
  for (const { u, v } of points) {
    const row = rows.get(Math.round(v)) ?? { count: 0, left: Infinity, right: -Infinity };
    rows.set(Math.round(v), { count: row.count + 1, left: Math.min(row.left, u), right: Math.max(row.right, u) });
  }
  const keys = [...rows.keys()].sort((a, b) => a - b);
  if (keys.length === 0) {
    return [];
  }
  const reach = Math.max(1, Math.round(size * 0.3));
  const densities = new Map<number, number>();
  const spans = new Map<number, number>();
  for (const key of keys) {
    let [left, right] = [Infinity, -Infinity];
    for (let near = key - reach; near <= key + reach; near += 1) {
      const row = rows.get(near);
      if (row !== undefined) [left, right] = [Math.min(left, row.left), Math.max(right, row.right)];
    }
    spans.set(key, right - left);
    densities.set(key, rows.get(key)!.count / Math.max(size, right - left));
  }
  /*
    The tail of one heavy letter from the line above says nothing about how
    dense these lines are.
  */
  const widest = Math.max(...spans.values());
  const sorted = keys
    .filter((key) => spans.get(key)! >= widest * MIN_LINE_SPAN)
    .map((key) => densities.get(key)!)
    .sort((a, b) => a - b);
  const typical = sorted[Math.floor(sorted.length * 0.9)]!;
  const cores: { from: number; to: number }[] = [];
  for (const key of keys) {
    if (densities.get(key)! < typical * CORE_SHARE) continue;
    const last = cores.at(-1);
    if (last !== undefined && key - last.to <= Math.max(1, size * 0.12)) {
      last.to = key;
    } else {
      cores.push({ from: key, to: key });
    }
  }
  const lines = cores.filter(({ from, to }) => to - from >= size * 0.22);
  return lines.map(({ from, to }) => {
    let [left, right, count] = [Infinity, -Infinity, 0];
    for (let v = from; v <= to; v += 1) {
      const row = rows.get(v);
      if (row !== undefined) [left, right, count] = [Math.min(left, row.left), Math.max(right, row.right), count + row.count];
    }
    return { height: to - from + 1, density: count / Math.max(1, right - left), left, right: right + 1, baseline: to + 1, middle: (from + to + 1) / 2 };
  });
}

/*
  Words shared out over lines so each line's type is as wide as its ink.
*/
export function breakToLines({ words, widths, measure }: { words: string; widths: readonly number[]; measure: (text: string) => number }): string[] | null {
  const parts = words.split(/\s+/).filter((part) => part !== "");
  if (parts.length < widths.length || widths.length === 0) {
    return null;
  }
  const allInk = widths.reduce((sum, width) => sum + width, 0);
  const spaces = widths.length - 1;
  const scale = allInk / Math.max(1, measure(parts.join(" ")) - spaces * measure(" "));
  /*
    Measuring words is slow, so every stretch is measured once.
  */
  const known = new Map<string, number>();
  const measureOnce = (from: number, to: number) => {
    const key = `${from}|${to}`;
    const width = known.get(key) ?? measure(parts.slice(from, to).join(" ")) * scale;
    known.set(key, width);
    return width;
  };
  const costs = new Map<string, { cost: number; lines: string[] }>();
  const solve = (from: number, line: number): { cost: number; lines: string[] } => {
    const key = `${from}|${line}`;
    const solved = costs.get(key);
    if (solved !== undefined) return solved;
    let best = { cost: Infinity, lines: [] as string[] };
    const isLast = line === widths.length - 1;
    for (let to = isLast ? parts.length : from + 1; to <= parts.length - (widths.length - 1 - line); to += 1) {
      const over = measureOnce(from, to) - widths[line]!;
      const own = over ** 2;
      if (own >= best.cost) {
        /*
          More words only make a line that is too long longer.
        */
        if (over > 0) break;
        continue;
      }
      const rest = isLast ? { cost: 0, lines: [] } : solve(to, line + 1);
      if (own + rest.cost < best.cost) best = { cost: own + rest.cost, lines: [parts.slice(from, to).join(" "), ...rest.lines] };
    }
    costs.set(key, best);
    return best;
  };
  const { cost, lines } = solve(0, 0);
  return Number.isFinite(cost) ? lines : null;
}
