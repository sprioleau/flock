import type { GraphicFontFace } from "@/lib/graphics/font-face";
import type { ArtLayer, LayeredArt } from "@/lib/graphics/layers/recipe";
import { EMAIL_WIDTH_PX } from "./email-width";
import {
  breakToLines,
  clampRect,
  findInk,
  findInkLines,
  fromFrame,
  getColorDistance,
  getCommonColor,
  insetRect,
  measureSkew,
  readPixel,
  toFrame,
  toHexColor,
  type Frame,
  type InkLine,
  type PixelRect,
  type Rgb,
} from "./ink";
import type { PictureBox, PictureItem } from "./reading";
import type { BandPixels } from "./tidy";

/*
  A note, card or sign that tilts, rebuilt as layers: every word and filled
  shape on it is lifted out of the picture and set again at the angle it
  had, on top of the picture without them.
*/

const isWords = (item: PictureItem) =>
  item.kind === "heading" || item.kind === "text" || item.kind === "label" || item.kind === "button" || (item.kind === "art" && item.words !== "" && item.fill !== null && item.keptBecause === "tilted");

export function toPixelRect({ box, pixels }: { box: PictureBox; pixels: BandPixels }): PixelRect {
  return { left: box.x * pixels.width, top: box.y * pixels.height, right: (box.x + box.width) * pixels.width, bottom: (box.y + box.height) * pixels.height };
}

/*
  Below this a tilt is a rounding error, and lines that don't get clearly
  sharper when turned are level.
*/
const MIN_TILT_DEGREES = 1;
const MIN_TILT_GAIN = 1.4;
const MIN_TILTED_WIDTH = 0.25;

function getTilt({ item, pixels }: { item: PictureItem; pixels: BandPixels }): number | null {
  if (!isWords(item) || item.box.width < MIN_TILTED_WIDTH) {
    return null;
  }
  const rect = toPixelRect({ box: item.box, pixels });
  const ink = findInk({ pixels, rect: item.fill === null ? rect : insetRect(rect) });
  if (ink === null) {
    return null;
  }
  const { degrees, gain } = measureSkew(ink.points);
  return Math.abs(degrees) >= MIN_TILT_DEGREES && gain >= MIN_TILT_GAIN ? degrees : null;
}

interface Cluster {
  members: { item: PictureItem; degrees: number }[];
  box: PictureBox;
}

function join(a: PictureBox, b: PictureBox): PictureBox {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

function getOverlap(a: PictureBox, b: PictureBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/*
  Lines on one panel stand this close, as a share of the email's width.
*/
const MAX_PANEL_GAP = 0.1;

export type GrowBox = (args: { box: PictureBox; others: readonly PictureBox[] }) => PictureBox;

/*
  Tilted words gathered per panel. The panel's box grows out from its words
  to the plain background, and takes in whatever else lies on it.
*/
export function gatherTiltedPanels({ items, pixels, grow }: { items: readonly PictureItem[]; pixels: BandPixels; grow: GrowBox }): PictureItem[] {
  const aspect = pixels.height / pixels.width;
  const clusters: Cluster[] = [];
  for (const item of [...items].sort((a, b) => a.box.y - b.box.y)) {
    const degrees = getTilt({ item, pixels });
    if (degrees === null) continue;
    const near = item.fill !== null ? undefined : clusters.find(({ box, members }) => {
      const gap = (item.box.y - (box.y + box.height)) * aspect;
      const shared = Math.min(box.x + box.width, item.box.x + item.box.width) - Math.max(box.x, item.box.x);
      return gap < MAX_PANEL_GAP && shared > 0 && members.every((member) => member.item.fill === null && Math.sign(member.degrees) === Math.sign(degrees));
    });
    if (near === undefined) {
      clusters.push({ members: [{ item, degrees }], box: item.box });
    } else {
      near.members.push({ item, degrees });
      near.box = join(near.box, item.box);
    }
  }
  if (clusters.length === 0) {
    return [...items];
  }
  let left = [...items];
  const panels = clusters.flatMap((cluster): PictureItem[] => {
    const own = new Set(cluster.members.map(({ item }) => item));
    if (![...own].every((item) => left.includes(item))) {
      return [];
    }
    /*
      Filled shapes under the words, row after row.
    */
    for (const item of [...left].sort((a, b) => a.box.y - b.box.y)) {
      if (!own.has(item) && isWords(item) && getIsOnPanel({ item, cluster, pixels })) {
        cluster.box = join(cluster.box, item.box);
      }
    }
    const photo = findPhotoUnder({ cluster, items: left });
    if (photo !== undefined) {
      const signs = [...own];
      left = left.filter((item) => item !== photo && !own.has(item));
      return [{ ...photo, box: signs.reduce((all, { box: next }) => join(all, next), photo.box), words: [photo.words, ...signs.map((item) => item.words)].filter((words) => words !== "").join("\n"), keptBecause: "on-photo" }];
    }
    const others = left.filter((item) => !own.has(item));
    const heldBack = others.filter((item) => isWords(item) && getOverlap(item.box, cluster.box) === 0 && !getIsOnPanel({ item, cluster, pixels })).map((item) => item.box);
    /*
      Once more from the taller box, for a corner that sticks out above or
      below the words.
    */
    let box = grow({ box: grow({ box: cluster.box, others: heldBack }), others: heldBack });
    const pictures: PictureItem[] = [];
    /*
      A photo that lies across the panel's edge belongs to it, and may reach
      further out.
    */
    for (const item of others) {
      const share = getOverlap(item.box, box) / (item.box.width * item.box.height);
      if (isWords(item) ? share > 0.5 : share > 0.02) {
        own.add(item);
        if (!isWords(item)) pictures.push(item);
      }
    }
    if (pictures.length > 0) {
      box = grow({ box: pictures.reduce((all, { box: next }) => join(all, next), box), others: heldBack });
    }
    left = left.filter((item) => !own.has(item));
    const words = [...own].filter(isWords).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
    const main = [...cluster.members].sort((a, b) => b.item.box.width - a.item.box.width)[0]!;
    const first = words[0]!;
    return [
      {
        ...first,
        kind: "art",
        box,
        column: 0,
        words: words.map((item) => item.words).join("\n"),
        keptBecause: "tilted",
        fill: words.length === 1 ? first.fill : null,
        align: "center",
        radius: words.length === 1 ? first.radius : 0,
        description: pictures.map((item) => item.description).filter((part) => part !== "").join(", "),
        panel: { degrees: main.degrees, items: words.flatMap((item) => splitStyles({ item: { ...item, tilt: cluster.members.find((member) => member.item === item)?.degrees ?? main.degrees }, pixels })) },
      },
    ];
  });
  return [...left, ...panels].sort((a, b) => a.box.y - b.box.y);
}

/*
  A small tilted tag stuck on a big photo is part of the photo. Bringing the
  whole photo in as a panel would cut it out of what is around it.
*/
const MIN_PHOTO_TO_TAG = 6;
const MIN_TAG_ON_PHOTO = 0.3;

function findPhotoUnder({ cluster, items }: { cluster: Cluster; items: readonly PictureItem[] }): PictureItem | undefined {
  const area = cluster.box.width * cluster.box.height;
  return items.find((item) => item.kind === "photo" && item.box.width * item.box.height > area * MIN_PHOTO_TO_TAG && getOverlap(item.box, cluster.box) > area * MIN_TAG_ON_PHOTO);
}

function getIsOnPanel({ item, cluster, pixels }: { item: PictureItem; cluster: Cluster; pixels: BandPixels }): boolean {
  const { box } = cluster;
  const isBeside = item.box.y < box.y + box.height && item.box.y + item.box.height > box.y;
  const gap = Math.max(item.box.y - (box.y + box.height), box.y - (item.box.y + item.box.height)) * (pixels.height / pixels.width);
  return !isBeside && gap < MAX_PANEL_GAP && cluster.members.every((member) => member.item.fill === null) && item.fill !== null && item.box.x >= box.x - 0.05 && item.box.x + item.box.width <= box.x + box.width + 0.1 && getIsOnPaper({ item, cluster, pixels });
}

const BOLD_SHARE = 1.35;
/*
  An average letter at a size of 100.
*/
const LETTER_WIDTH = 48;

/*
  A sign-off often has one bold line at an angle of its own. Such lines
  become their own item, so each keeps its weight and tilt.
*/
function splitStyles({ item, pixels }: { item: PictureItem; pixels: BandPixels }): PictureItem[] {
  const rect = toPixelRect({ box: item.box, pixels });
  const size = ((item.size ?? 16) * pixels.width) / EMAIL_WIDTH_PX;
  const frame: Frame = { degrees: item.tilt ?? 0, center: { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 } };
  const words = item.words.replace(/\*\*/g, "");
  const all = item.fill === null && !item.isBold ? (findTextLines({ item, frame, pixels, size, within: null })?.lines ?? []) : [];
  const lines = pickRun({ lines: all, words, size, measure: (text) => text.length * LETTER_WIDTH });
  const lightest = Math.min(...lines.map(({ density }) => density));
  const isBold = lines.map(({ density }) => density > lightest * BOLD_SHARE);
  const texts = lines.length > 1 && isBold.includes(true) ? breakToLines({ words, widths: lines.map((line) => line.right - line.left), measure: (text) => text.length }) : null;
  if (texts === null) {
    return [item];
  }
  const runs: { isBold: boolean; from: number; to: number }[] = [];
  isBold.forEach((bold, index) => {
    const last = runs.at(-1);
    if (last?.isBold === bold) last.to = index;
    else runs.push({ isBold: bold, from: index, to: index });
  });
  return runs.map((run): PictureItem => {
    const own = lines.slice(run.from, run.to + 1);
    const corners = own.flatMap((line) => [line.left, line.right].flatMap((u) => [line.baseline - size * 0.8, line.baseline + size * 0.2].map((v) => fromFrame({ frame, u, v }))));
    const [left, top] = [Math.min(...corners.map(({ x }) => x)), Math.min(...corners.map(({ y }) => y))];
    const box = {
      x: left / pixels.width,
      y: top / pixels.height,
      width: (Math.max(...corners.map(({ x }) => x)) - left) / pixels.width,
      height: (Math.max(...corners.map(({ y }) => y)) - top) / pixels.height,
    };
    const part = { ...item, box, isBold: run.isBold, words: texts.slice(run.from, run.to + 1).join(" ") };
    return { ...part, tilt: getTilt({ item: part, pixels }) ?? item.tilt ?? 0 };
  });
}

/*
  The same color shows around both: they lie on one sheet.
*/
function getIsOnPaper({ item, cluster, pixels }: { item: PictureItem; cluster: Cluster; pixels: BandPixels }): boolean {
  const paper = findInk({ pixels, rect: toPixelRect({ box: cluster.members[0]!.item.box, pixels }) })?.ground;
  const rect = toPixelRect({ box: item.box, pixels });
  const reach = pixels.width * 0.012;
  const { left, right, top, bottom } = clampRect({ rect: { left: rect.left - reach, right: rect.right + reach, top: rect.top - reach, bottom: rect.bottom + reach }, pixels });
  const colors: Rgb[] = [];
  for (let x = left; x < right; x += 2) colors.push(readPixel({ pixels, x, y: top }), readPixel({ pixels, x, y: bottom - 1 }));
  const around = getCommonColor({ colors });
  return paper !== undefined && around !== null && getColorDistance(paper, around) < PAPER_DISTANCE;
}

const PAPER_DISTANCE = 12;

/*
  The panel as layers
*/

export type GetFace = (args: { family: string; weight: number }) => Promise<GraphicFontFace | null>;

interface FramedRect {
  u: number;
  v: number;
  width: number;
  height: number;
}

export interface PanelPlan {
  layers: ArtLayer[];
  /*
    What to paint over: ink inside these, or everything for a filled shape.
  */
  erase: { frame: Frame; rect: FramedRect; ground: Rgb | null; ink: Rgb | null }[];
}

const LAYER_DEFAULTS = { opacity: 1, shadow: "none", isFlipped: false, isHidden: false, isLocked: false } as const;

function getShare(values: readonly number[], share: number): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length * share)] ?? 0;
}

function getMedian(values: readonly number[]): number {
  return getShare(values, 0.5);
}

const FILL_REACH = 46;
const MIN_FILL_REACH = 8;

/*
  Where a filled shape sits, measured from its color.
*/
export function findShape({ item, frame, pixels }: { item: PictureItem; frame: Frame; pixels: BandPixels }): { rect: FramedRect; fill: Rgb; radius: number } | null {
  const loose = pixels.width * 0.03;
  const box = toPixelRect({ box: item.box, pixels });
  const rect = clampRect({ rect: { left: box.left - loose, top: box.top - loose, right: box.right + loose, bottom: box.bottom + loose }, pixels });
  const core = clampRect({ rect: box, pixels });
  const colors: Rgb[] = [];
  for (let y = core.top; y < core.bottom; y += 2) for (let x = core.left; x < core.right; x += 2) colors.push(readPixel({ pixels, x, y }));
  const fill = getCommonColor({ colors });
  if (fill === null) {
    return null;
  }
  /*
    A pale sign on a pale ground: halfway between the two is the edge.
  */
  const around: Rgb[] = [];
  for (let x = rect.left; x < rect.right; x += 2) around.push(readPixel({ pixels, x, y: rect.top }), readPixel({ pixels, x, y: rect.bottom - 1 }));
  const ground = getCommonColor({ colors: around });
  const reach = Math.min(FILL_REACH, Math.max(MIN_FILL_REACH, ground === null ? FILL_REACH : getColorDistance(ground, fill) / 2));
  const rows = new Map<number, { left: number; right: number; count: number }>();
  for (let y = rect.top; y < rect.bottom; y += 1) {
    for (let x = rect.left; x < rect.right; x += 1) {
      if (getColorDistance(readPixel({ pixels, x, y }), fill) > reach) continue;
      const { u, v } = toFrame({ frame, x, y });
      const row = rows.get(Math.round(v)) ?? { left: u, right: u, count: 0 };
      rows.set(Math.round(v), { left: Math.min(row.left, u), right: Math.max(row.right, u), count: row.count + 1 });
    }
  }
  const widest = getMedian([...rows.values()].map((row) => row.right - row.left).filter((width) => width > (box.right - box.left) * 0.5));
  const solid = [...rows.entries()].filter(([, row]) => row.right - row.left > widest * 0.5 && row.count > widest * 0.3).sort((a, b) => a[0] - b[0]);
  if (widest === 0 || solid.length < 6) {
    return null;
  }
  const [top, bottom] = [solid[0]![0], solid.at(-1)![0] + 1];
  const [left, right] = [getShare(solid.map(([, row]) => row.left), 0.1), getShare(solid.map(([, row]) => row.right), 0.9) + 1];
  /*
    How far the top row is pulled in is how round the corners are.
  */
  const height = bottom - top;
  const inset = solid[Math.min(2, solid.length - 1)]![1].left - left;
  const isPill = item.radius * 2 * (pixels.width / EMAIL_WIDTH_PX) >= height;
  return { rect: { u: left, v: top, width: right - left, height }, fill, radius: isPill ? height / 2 : Math.min(height / 2, Math.max(0, inset * 1.6)) };
}

interface TextLines {
  isUnderlined: boolean;
  lines: InkLine[];
  ground: Rgb;
  color: Rgb;
}

export function findTextLines({ item, frame, pixels, size, within, clip = null, behind = null }: { item: PictureItem; frame: Frame; pixels: BandPixels; size: number; within: PixelRect | null; /* The part of `within` that is on the tag itself. */ clip?: FramedRect | null; behind?: string | null }): TextLines | null {
  const box = toPixelRect({ box: item.box, pixels });
  const ink = findInk({ pixels, rect: within ?? box, behind });
  if (ink === null) {
    return null;
  }
  /*
    Boxes cut into their first or last line, so the letters around the box
    count too when they have the same color.
  */
  const slack = { x: size * 0.3, y: size * 0.75 };
  /*
    The line under a link can hang well below its words.
  */
  const below = item.fill === null && (item.kind === "button" || box.bottom - box.top < size * MAX_LINK_BOX) ? size : slack.y;
  const around = clampRect({ rect: within ?? { left: box.left - slack.x, top: box.top - slack.y, right: box.right + slack.x, bottom: box.bottom + below }, pixels });
  const reach = getColorDistance(ink.ground, ink.color);
  const rect = within === null && frame.degrees === 0 ? finishWord({ rect: around, box, pixels, size, getIsInk: (color) => getColorDistance(color, ink.color) < reach * 0.5 }) : around;
  /*
    On a tag, everything that isn't the tag is part of its line, such as a
    first word or a ring in another color.
  */
  const isAnyColor = within !== null && item.tilt !== undefined;
  const points: { u: number; v: number }[] = [];
  for (let y = rect.top; y < rect.bottom; y += 1) {
    for (let x = rect.left; x < rect.right; x += 1) {
      const color = readPixel({ pixels, x, y });
      if (isAnyColor ? getColorDistance(color, ink.ground) <= reach * 0.5 : getColorDistance(color, ink.color) >= reach * 0.5) continue;
      const point = toFrame({ frame, x, y });
      if (clip === null || (point.u >= clip.u && point.u <= clip.u + clip.width && point.v >= clip.v && point.v <= clip.v + clip.height)) points.push(point);
    }
  }
  const underline = frame.degrees === 0 && item.panel === undefined && (box.bottom - box.top) < size * MAX_ONE_LINE_BOX ? findUnderline({ points, size }) : null;
  const lines = findInkLines({ points: underline === null ? points : points.filter(({ v }) => Math.round(v) < underline), size });
  return lines.length === 0 ? null : { isUnderlined: underline !== null, lines, ground: ink.ground, color: ink.color };
}

const MAX_LINK_BOX = 1.5;
const MAX_LETTER_GAP = 0.18;
const MAX_WORD_REST = 5;

/*
  A narrow box can end inside a word. Letters that follow without the room of
  a space belong to that word.
*/
function finishWord({ rect, box, pixels, size, getIsInk }: { rect: PixelRect; box: PixelRect; pixels: BandPixels; size: number; getIsInk: (color: Rgb) => boolean }): PixelRect {
  const [top, bottom] = [Math.max(0, Math.round(box.top)), Math.min(pixels.height, Math.round(box.bottom))];
  const hasInk = (x: number) => Array.from({ length: Math.max(0, bottom - top) }, (_, step) => top + step).some((y) => getIsInk(readPixel({ pixels, x, y })));
  const gap = Math.max(2, Math.round(size * MAX_LETTER_GAP));
  const walk = ({ start, step }: { start: number; step: 1 | -1 }) => {
    let last = start;
    for (let x = start; x >= 0 && x < pixels.width && Math.abs(x - start) <= size * MAX_WORD_REST; x += step) {
      if (hasInk(x)) last = x;
      else if (Math.abs(x - last) > gap) return last;
    }
    /*
      Ink that never ends is not a word.
    */
    return start;
  };
  const isCut = (from: number) => Array.from({ length: gap }, (_, step) => from + step).some((x) => x >= 0 && x < pixels.width && hasInk(x));
  const [left, right] = [Math.floor(rect.left), Math.ceil(rect.right) - 1];
  return {
    ...rect,
    left: isCut(left) ? Math.min(rect.left, walk({ start: left, step: -1 })) : rect.left,
    right: isCut(right - gap + 1) ? Math.max(rect.right, walk({ start: right, step: 1 }) + 1) : rect.right,
  };
}

const MAX_ONE_LINE_BOX = 3.2;
const MIN_UNDERLINE_SHARE = 0.75;
const MAX_UNDERLINE_ROWS = 0.2;
const MAX_UNDERLINE_OVERHANG = 0.15;

/*
  Where the line under some words starts: a thin run of rows drawn nearly all
  the way across, with letters above it.
*/
export function findUnderline({ points, size }: { points: readonly { u: number; v: number }[]; size: number }): number | null {
  const rows = new Map<number, number>();
  const ends = new Map<number, { left: number; right: number }>();
  for (const { u, v } of points) {
    const row = Math.round(v);
    const end = ends.get(row);
    rows.set(row, (rows.get(row) ?? 0) + 1);
    ends.set(row, { left: Math.min(u, end?.left ?? u), right: Math.max(u, end?.right ?? u) });
  }
  /*
    Letters leave gaps between them, a line hardly does.
  */
  const getLongestRun = (row: number) => {
    const across = points.filter(({ v }) => Math.round(v) === row).map(({ u }) => u).sort((a, b) => a - b);
    let [longest, start] = [0, 0];
    across.forEach((u, index) => {
      if (index > 0 && u - across[index - 1]! > 1.5) start = index;
      longest = Math.max(longest, index - start + 1);
    });
    return longest;
  };
  /*
    It starts and ends where the letters right above it do. The edge of a
    picture runs on past them, and words further up can be wider or narrower.
  */
  const getIsUnderLetters = (row: number) => {
    const own = ends.get(row)!;
    const near = [...ends].filter(([other]) => other < row - 1 && other > row - size).map(([, end]) => end);
    if (near.length < size * MIN_LETTER_ROWS) {
      return false;
    }
    const [left, right] = [Math.min(...near.map((end) => end.left)), Math.max(...near.map((end) => end.right))];
    const slack = Math.max(2, size * MAX_UNDERLINE_OVERHANG);
    return Math.abs(own.left - left) <= slack && Math.abs(own.right - right) <= slack && rows.get(row)! > (right - left + 1) * MIN_UNDERLINE_SHARE && getLongestRun(row) > size;
  };
  const full = [...rows.keys()].filter(getIsUnderLetters).sort((a, b) => a - b);
  const [first, last] = [full[0], full.at(-1)];
  if (first === undefined || last === undefined || last - first + 1 > Math.max(2, size * MAX_UNDERLINE_ROWS)) {
    return null;
  }
  const above = [...rows].filter(([row]) => row < first);
  const below = [...rows].filter(([row, count]) => row > last + 1 && count > 0);
  return above.length >= size * MIN_LETTER_ROWS && below.length <= above.length / 2 ? first : null;
}

const MIN_LETTER_ROWS = 0.35;

/*
  Lines that belong to this item and not to the one above or below it.
*/
function keepOwnLines({ found, item, items, frame, pixels }: { found: TextLines; item: PictureItem; items: readonly PictureItem[]; frame: Frame; pixels: BandPixels }): TextLines {
  const getSpan = (one: PictureItem) => {
    const rect = toPixelRect({ box: one.box, pixels });
    const middle = toFrame({ frame, x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 }).v;
    const lean = ((rect.right - rect.left) * Math.abs(Math.sin((frame.degrees * Math.PI) / 180))) / 2;
    const half = Math.max(1, (rect.bottom - rect.top) / 2 - lean);
    return { from: middle - half, to: middle + half };
  };
  const getMiss = ({ span, at }: { span: { from: number; to: number }; at: number }) => Math.max(0, span.from - at, at - span.to);
  const rivals = items.filter((other) => other !== item && other.box.x < item.box.x + item.box.width && other.box.x + other.box.width > item.box.x).map(getSpan);
  const own = getSpan(item);
  return { ...found, lines: found.lines.filter((line) => rivals.every((span) => getMiss({ span, at: line.middle }) >= getMiss({ span: own, at: line.middle }))) };
}

const DEFAULT_FAMILY = "Inter";
const MARKER_DISTANCE = 24;
const MARKER_REACHES = [0.6, 0.2] as const;
const MARKER = /^[Oo○•◦]\s+(?=\S)/;

/*
  A small ring before the words reads like a letter O, or is not read at all.
  Then it is one when a round shape with a gap after it comes before words
  that don't start with a single letter.
*/
function findMarkerFrom({ item, line, frame, pixels, ground, size, reach }: { item: PictureItem; line: InkLine; frame: Frame; pixels: BandPixels; ground: Rgb; size: number; reach: number }): { rect: FramedRect; inside: Rgb; edge: Rgb; textLeft: number } | null {
  const isNamed = MARKER.test(item.words);
  if (!isNamed && item.words.replace(/\*\*/g, "").trim().split(/\s+/)[0]!.length < 2) {
    return null;
  }
  const read = (u: number, v: number) => {
    const { x, y } = fromFrame({ frame, u, v });
    return readPixel({ pixels, x: Math.min(pixels.width - 1, Math.max(0, Math.round(x))), y: Math.min(pixels.height - 1, Math.max(0, Math.round(y))) });
  };
  const isBusy = (u: number) => Array.from({ length: Math.ceil(size) }, (_, step) => line.baseline - size * 0.8 + step).some((v) => getColorDistance(read(u, v), ground) > MARKER_DISTANCE);
  let left = line.left - size * reach;
  while (left < line.left + size && !isBusy(left)) left += 0.5;
  let right = left;
  while (right < left + size * 1.2 && isBusy(right)) right += 0.5;
  let textLeft = right;
  while (textLeft < right + size && !isBusy(textLeft)) textLeft += 0.5;
  const middle = (left + right) / 2;
  const rows = Array.from({ length: Math.ceil(size * 1.2) }, (_, step) => line.baseline - size + step).filter((v) => getColorDistance(read(middle, v), ground) > MARKER_DISTANCE);
  if (rows.length < 3) {
    return null;
  }
  const [top, bottom] = [rows[0]!, rows.at(-1)! + 1];
  const inside = read(middle, (top + bottom) / 2);
  const rim = Array.from({ length: Math.ceil((right - left) / 2) }, (_, step) => read(left + step * 0.5, (top + bottom) / 2)).reduce((best, color) => (getColorDistance(color, ground) > getColorDistance(best, ground) ? color : best));
  const isRing = isNamed ? Math.abs(bottom - top - (right - left)) < size * 0.35 : Math.abs(bottom - top - (right - left)) < size * MAX_RING_SKEW && textLeft - right > size * MIN_RING_GAP;
  /*
    Blur reaches further along the line than across it, and a ring is round.
  */
  const across = Math.min(right - left, bottom - top);
  return isRing ? { rect: { u: middle - across / 2, v: (top + bottom - across) / 2, width: across, height: across }, inside, edge: rim, textLeft } : null;
}

const MAX_RING_SKEW = 0.15;
const MIN_RING_GAP = 0.25;

/*
  The edge of the tag can be taken for the ring, so a second look starts
  closer to the words.
*/
export function findMarker(args: Omit<Parameters<typeof findMarkerFrom>[0], "reach">): ReturnType<typeof findMarkerFrom> {
  return findMarkerFrom({ ...args, reach: MARKER_REACHES[0] }) ?? findMarkerFrom({ ...args, reach: MARKER_REACHES[1] });
}

export function stripMarker(words: string): string {
  return words.replace(MARKER, "");
}

/*
  Loose boxes overlap, so a line of the words above can still be in here. The
  right lines are those the words fill evenly, near the size they were read at.
*/
function pickRun({ lines, words, size, measure }: { lines: InkLine[]; words: string; size: number; measure: (text: string) => number }): InkLine[] {
  const runs = lines.flatMap((_, from) => lines.slice(from).map((__, more) => lines.slice(from, from + more + 1)));
  const rated = runs.flatMap((run) => {
    const texts = breakToLines({ words, widths: run.map((line) => line.right - line.left), measure });
    if (texts === null) {
      return [];
    }
    const sizes = texts.map((text, index) => ((run[index]!.right - run[index]!.left) / measure(text)) * 100);
    const misses = sizes.map((one) => Math.abs(Math.log(one / getMedian(sizes))));
    return [{ run, miss: Math.abs(Math.log(getMedian(sizes) / size)) + Math.max(...misses) }];
  });
  const whole = rated.find(({ run }) => run.length === lines.length);
  const best = [...rated].sort((a, b) => a.miss - b.miss)[0];
  return best === undefined || (whole !== undefined && whole.miss <= best.miss + MIN_RUN_GAIN) ? lines : best.run;
}

const MIN_RUN_GAIN = 0.05;
/*
  Words set in the middle of a shape stay this far from its sides.
*/
const SHAPE_ROOM = 0.94;

/*
  Every number here is in the picture's px until the last step, which turns
  them into the email's.
*/
export async function planPanelLayers({ panel, box, pixels, getFace }: { panel: NonNullable<PictureItem["panel"]>; box: PictureBox; pixels: BandPixels; getFace: GetFace }): Promise<PanelPlan | null> {
  const toEmail = EMAIL_WIDTH_PX / pixels.width;
  const rect = toPixelRect({ box, pixels });
  const center = { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
  const plan: PanelPlan = { layers: [], erase: [] };
  const reachRight = Math.max(...panel.items.map((item) => toPixelRect({ box: item.box, pixels }).right)) - center.x;
  const place = ({ frame, rect: own }: { frame: Frame; rect: FramedRect }) => {
    const middle = fromFrame({ frame, u: own.u + own.width / 2, v: own.v + own.height / 2 });
    return {
      x: (middle.x - rect.left - own.width / 2) * toEmail,
      y: (middle.y - rect.top - own.height / 2) * toEmail,
      width: own.width * toEmail,
      height: own.height * toEmail,
      rotation: frame.degrees,
    };
  };
  for (const [index, item] of panel.items.entries()) {
    const size = (item.size ?? 16) / toEmail;
    const weight = item.weight ?? (item.isBold ? 700 : 400);
    const font = { family: item.webFont ?? DEFAULT_FAMILY };
    const face = await getFace({ family: font.family, weight });
    if (face === null) {
      return null;
    }
    const frame: Frame = { degrees: item.tilt ?? panel.degrees, center };
    const name = item.words.replace(/\*\*/g, "").replace(/\s+/g, " ").slice(0, 40);
    const group = item.fill === null ? null : `sign-${index + 1}`;
    let found: TextLines | null;
    let within: FramedRect | null = null;
    if (item.fill !== null) {
      const shape = findShape({ item, frame, pixels });
      if (shape === null) {
        return null;
      }
      within = shape.rect;
      plan.layers.push({
        ...LAYER_DEFAULTS,
        ...place({ frame, rect: shape.rect }),
        id: `shape-${index + 1}`,
        name: `${name} shape`.slice(0, 80),
        group,
        type: "shape",
        shape: "box",
        fill: toHexColor(shape.fill),
        stroke: "#ffffff",
        strokeWidth: 0,
        isDashed: false,
        radius: Math.round(shape.radius * toEmail),
      });
      plan.erase.push({ frame, rect: shape.rect, ground: null, ink: null });
      const inset = Math.max(2, shape.rect.height * 0.12);
      const clip: FramedRect = { u: shape.rect.u + inset, v: shape.rect.v + inset, width: shape.rect.width - inset * 2, height: shape.rect.height - inset * 2 };
      /*
        A wide tilted tag reaches well past the box between two of its
        corners, so all four count.
      */
      const corners = [clip.u, clip.u + clip.width].flatMap((u) => [clip.v, clip.v + clip.height].map((v) => fromFrame({ frame, u, v })));
      const inside = clampRect({
        rect: {
          left: Math.min(...corners.map(({ x }) => x)),
          top: Math.min(...corners.map(({ y }) => y)),
          right: Math.max(...corners.map(({ x }) => x)),
          bottom: Math.max(...corners.map(({ y }) => y)),
        },
        pixels,
      });
      found = findTextLines({ item, frame, pixels, size, within: inside, clip });
    } else {
      const all = findTextLines({ item, frame, pixels, size, within: null });
      const own = all === null ? null : keepOwnLines({ found: all, item, items: panel.items, frame, pixels });
      found = own === null ? null : { ...own, lines: pickRun({ lines: own.lines, words: item.words.replace(/\*\*/g, ""), size, measure: (text) => face.measure({ text, size: 100, tracking: 0 }) }) };
    }
    if (found === null || found.lines.length === 0) {
      return null;
    }
    const { lines, color } = found;
    const measure = (text: string) => face.measure({ text, size: 100, tracking: 0 });
    if (within !== null && lines.length > 1 && lines.at(-1)!.baseline - lines[0]!.baseline > within.height) {
      return null;
    }
    const marker = findMarker({ item, line: lines[0]!, frame, pixels, ground: found.ground, size });
    if (marker !== null) {
      plan.layers.push({
        ...LAYER_DEFAULTS,
        ...place({ frame, rect: marker.rect }),
        id: `dot-${index + 1}`,
        name: "Dot",
        group,
        type: "shape",
        shape: "ellipse",
        fill: toHexColor(marker.inside),
        stroke: toHexColor(marker.edge),
        strokeWidth: 1,
        isDashed: false,
        radius: 0,
      });
      lines[0] = { ...lines[0]!, left: marker.textLeft };
    }
    const words = marker === null && face.canDraw(item.words) ? item.words : stripMarker(item.words);
    const texts = breakToLines({ words: words.replace(/\*\*/g, ""), widths: lines.map((line) => line.right - line.left), measure });
    if (texts === null) {
      return null;
    }
    const fitted = getMedian(texts.map((text, line) => ((lines[line]!.right - lines[line]!.left) / measure(text)) * 100));
    const pitch = lines.length > 1 ? (lines.at(-1)!.baseline - lines[0]!.baseline) / (lines.length - 1) : fitted * 1.2;
    const [left, right] = [Math.min(...lines.map((line) => line.left)), Math.max(...lines.map((line) => line.right))];
    const isCentered = lines.length === 1 ? item.fill !== null : (item.fill === null || item.align === "center") && (getSpread(lines.map((line) => (line.left + line.right) / 2)) < getSpread(lines.map((line) => line.left)));
    const needed = Math.max(...texts.map((text) => face.measure({ text, size: fitted, tracking: 0 }))) + 4;
    /*
      Longer words than these get the room there is before they wrap.
    */
    const middle = (left + right) / 2;
    const room =
      within === null
        ? isCentered
          ? 0
          : reachRight - left
        : isCentered
          ? Math.min(middle - within.u, within.u + within.width - middle) * 2 * SHAPE_ROOM
          : within.u + within.width * SHAPE_ROOM - left;
    const width = Math.max(right - left, needed, room);
    /*
      The first baseline of a text layer sits half a line and half a capital
      below its top.
    */
    const top = lines[0]!.baseline - pitch / 2 - (face.capHeight * fitted) / 2;
    const textRect = {
      u: isCentered ? middle - width / 2 : left - face.getLeadingSpace(texts[0]!, fitted),
      v: top,
      width,
      height: pitch * lines.length,
    };
    const lead = isCentered ? null : findLead({ text: texts[0]!, line: lines[0]!, size: fitted, frame, pixels, ground: found.ground, measure });
    const getTextLayer = ({ id, text, rect: own, isLead }: { id: string; text: string; rect: FramedRect; isLead: boolean }): ArtLayer => ({
      ...LAYER_DEFAULTS,
      ...place({ frame, rect: own }),
      id,
      name: text.replace(/\n/g, " ").slice(0, 40),
      group,
      type: "text",
      text: text.slice(0, 400),
      font,
      weight,
      size: Math.min(400, Math.max(6, Math.round(fitted * toEmail * 10) / 10)),
      lineHeight: Math.min(3, Math.max(0.7, Math.round((pitch / fitted) * 100) / 100)),
      letterSpacing: 0,
      align: isCentered ? "center" : "left",
      fill: isLead && lead !== null ? toHexColor(lead.color) : (item.color ?? toHexColor(color)),
      ...(isLead ? { weight: 700 } : {}),
    });
    if (lead === null) {
      plan.layers.push(getTextLayer({ id: `text-${index + 1}`, text: texts.join("\n"), rect: textRect, isLead: false }));
    } else {
      /*
        One layer holds one color, so the words that stand out get their own.
      */
      const row = { ...textRect, height: pitch };
      plan.layers.push(getTextLayer({ id: `lead-${index + 1}`, text: lead.text, rect: { ...row, width: lead.left - lines[0]!.left + fitted * 0.2 }, isLead: true }));
      plan.layers.push(getTextLayer({ id: `text-${index + 1}`, text: lead.rest, rect: { ...row, u: lead.left - face.getLeadingSpace(lead.rest, fitted), width: face.measure({ text: lead.rest, size: fitted, tracking: 0 }) + 4 }, isLead: false }));
      if (texts.length > 1) {
        plan.layers.push(getTextLayer({ id: `more-${index + 1}`, text: texts.slice(1).join("\n"), rect: { ...textRect, v: textRect.v + pitch, height: pitch * (texts.length - 1) }, isLead: false }));
      }
    }
    if (within === null) {
      for (const line of lines) {
        plan.erase.push({
          frame,
          rect: { u: line.left - fitted * 0.25, v: line.baseline - fitted * 1.05, width: line.right - line.left + fitted * 0.5, height: fitted * 1.45 },
          ground: found.ground,
          ink: found.color,
        });
      }
    }
  }
  /*
    Shapes go under all words.
  */
  plan.layers.sort((a, b) => Number(a.type === "text") - Number(b.type === "text"));
  return plan;
}

const MIN_LEAD_DISTANCE = 90;

/*
  First words set in another color than the rest of their line, such as a
  label before a sentence.
*/
function findLead({ text, line, size, frame, pixels, ground, measure }: { text: string; line: InkLine; size: number; frame: Frame; pixels: BandPixels; ground: Rgb; measure: (text: string) => number }): { text: string; rest: string; left: number; color: Rgb } | null {
  const words = text.split(" ");
  const scale = (line.right - line.left) / measure(text);
  const spans = words.map((word, index) => {
    const from = line.left + measure(words.slice(0, index).join(" ") + (index === 0 ? "" : " ")) * scale;
    const colors: Rgb[] = [];
    for (let v = line.baseline - size * 0.7; v < line.baseline; v += 0.5) {
      for (let u = from; u < from + measure(word) * scale; u += 0.5) {
        const { x, y } = fromFrame({ frame, u, v });
        if (x < 0 || y < 0 || x >= pixels.width || y >= pixels.height) continue;
        const color = readPixel({ pixels, x: Math.floor(x), y: Math.floor(y) });
        if (getColorDistance(color, ground) > MIN_LEAD_DISTANCE) colors.push(color);
      }
    }
    return { from, color: getCommonColor({ colors, getWeight: (color) => getColorDistance(color, ground) }) };
  });
  const main = spans.at(-1)!.color;
  if (main === null) {
    return null;
  }
  const count = spans.findIndex(({ color }) => color === null || getColorDistance(color, main) < MIN_LEAD_DISTANCE);
  return count < 1 ? null : { text: words.slice(0, count).join(" "), rest: words.slice(count).join(" "), left: spans[count]!.from, color: spans[0]!.color! };
}

function getSpread(values: readonly number[]): number {
  return Math.max(...values) - Math.min(...values);
}

const INK_TRACE = 0.22;
const BUSY_INK_TRACE = 0.45;
const MAX_INK_COVER = 0.5;

/*
  The panel without its words. Each hole is filled from both ends along the
  direction of the lines, so ruled paper keeps its rules.
*/
export function eraseWords({ plan, box, pixels }: { plan: Pick<PanelPlan, "erase">; box: PictureBox; pixels: BandPixels }): { data: Buffer; width: number; height: number; isFlat: Rgb | null } {
  const area = clampRect({ rect: toPixelRect({ box, pixels }), pixels });
  const [width, height] = [area.right - area.left, area.bottom - area.top];
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(readPixel({ pixels, x: x + area.left, y: y + area.top }), (y * width + x) * 3);
  }
  const hole = new Uint8Array(width * height);
  const mark = ({ x, y, spread }: { x: number; y: number; spread: number }) => {
    for (let dy = -spread; dy <= spread; dy += 1) {
      for (let dx = -spread; dx <= spread; dx += 1) {
        const [px, py] = [x + dx, y + dy];
        if (px >= 0 && py >= 0 && px < width && py < height) hole[py * width + px] = 1;
      }
    }
  };
  const directions = new Float32Array(width * height);
  const edge = Math.max(2, Math.round(pixels.width / 300));
  for (const { frame, rect, ground, ink } of plan.erase) {
    const grown = ink === null ? { u: rect.u - edge, v: rect.v - edge, width: rect.width + edge * 2, height: rect.height + edge * 2 } : rect;
    const reach = ink === null || ground === null ? 0 : getColorDistance(ink, ground);
    const drawn: { x: number; y: number; isInk: boolean }[] = [];
    let inside = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const { u, v } = toFrame({ frame, x: x + area.left, y: y + area.top });
        if (u < grown.u || v < grown.v || u > grown.u + grown.width || v > grown.v + grown.height) continue;
        directions[y * width + x] = frame.degrees;
        inside += 1;
        if (ink === null || ground === null) {
          hole[y * width + x] = 1;
          continue;
        }
        const color = readPixel({ pixels, x: x + area.left, y: y + area.top });
        if (getColorDistance(color, ground) > reach * INK_TRACE) {
          drawn.push({ x, y, isInk: getColorDistance(color, ink) < reach * BUSY_INK_TRACE });
        }
      }
    }
    /*
      Letters never fill most of their box. When this much differs from the
      ground, a photo lies behind them and only the letters come out.
    */
    const isBusy = drawn.length > inside * MAX_INK_COVER;
    for (const { x, y, isInk } of drawn) {
      if (!isBusy || isInk) mark({ x, y, spread: isBusy ? edge * 2 : edge });
    }
  }
  const source = Buffer.from(data);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (hole[y * width + x] === 0) continue;
      const angle = (directions[y * width + x]! * Math.PI) / 180;
      const [stepX, stepY] = [Math.cos(angle), Math.sin(angle)];
      const ends = [-1, 1].flatMap((side) => {
        for (let far = 1; far < width; far += 1) {
          const [px, py] = [Math.round(x + stepX * far * side), Math.round(y + stepY * far * side)];
          if (px < 0 || py < 0 || px >= width || py >= height) return [];
          if (hole[py * width + px] === 0) return [{ far, at: (py * width + px) * 3 }];
        }
        return [];
      });
      const total = ends.reduce((sum, { far }) => sum + 1 / far, 0);
      for (let channel = 0; channel < 3 && ends.length > 0; channel += 1) {
        data[(y * width + x) * 3 + channel] = Math.round(ends.reduce((sum, { far, at }) => sum + source[at + channel]! / far, 0) / total);
      }
    }
  }
  return { data, width, height, isFlat: getFlatColor({ data, width, height }) };
}

const FLAT_DISTANCE = 14;

function getFlatColor({ data, width, height }: { data: Buffer; width: number; height: number }): Rgb | null {
  const colors: Rgb[] = [];
  for (let at = 0; at < width * height; at += 5) colors.push([data[at * 3]!, data[at * 3 + 1]!, data[at * 3 + 2]!]);
  const common = getCommonColor({ colors });
  return common !== null && colors.filter((color) => getColorDistance(color, common) > FLAT_DISTANCE).length < colors.length * 0.002 ? common : null;
}

/*
  The finished picture: words and shapes on top of what is left of the
  original, or on a plain color when nothing else was there.
*/
export function buildPanelArt({ plan, box, pixels, paper }: { plan: PanelPlan; box: PictureBox; pixels: BandPixels; paper: { src: string; alt: string } | { color: string } }): LayeredArt {
  const area = clampRect({ rect: toPixelRect({ box, pixels }), pixels });
  const width = Math.max(16, Math.round(((area.right - area.left) / pixels.width) * EMAIL_WIDTH_PX));
  const height = Math.max(16, Math.round(((area.bottom - area.top) / pixels.width) * EMAIL_WIDTH_PX));
  const base: ArtLayer[] =
    "color" in paper
      ? []
      : [
          {
            ...LAYER_DEFAULTS,
            id: "background",
            name: "Background picture",
            x: 0,
            y: 0,
            width,
            height,
            rotation: 0,
            group: null,
            type: "image",
            src: paper.src,
            ...(paper.alt === "" ? {} : { alt: paper.alt }),
            shape: "box",
            stroke: "#ffffff",
            strokeWidth: 0,
            isDashed: false,
            radius: 0,
          },
        ];
  return { kind: "layers", version: 1, width, height, background: "color" in paper ? paper.color : "transparent", layers: [...base, ...plan.layers] };
}
