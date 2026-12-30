import { EMAIL_WIDTH_PX } from "./email-width";
import { getColorDistance, getCommonColor, readPixel, toHexColor, toRgb, type PixelRect, type Rgb } from "./ink";
import type { PictureBox, PictureItem } from "./reading";
import type { BandPixels } from "./tidy";
import { toPixelRect } from "./tilted-panels";

/*
  A card is a box with things on it: its own fill, a thin outline or a soft
  shadow, often under a photo that runs to its edges. The model never lists
  one, so cards are found by walking out from the words until the ground
  changes on every side.
*/

export interface PictureCard {
  box: PictureBox;
  fill: string;
  /*
    In email pixels.
  */
  radius: number;
  border: { size: number; color: string } | null;
  shadow: { x: number; y: number; blur: number; color: string } | null;
}

/*
  Channel distance of a whole line from the card's fill. Averaging a line
  leaves so little noise that even a faint shadow stands out.
*/
const MIN_EDGE = 3.5;
const MAX_SEARCH = 0.45;
const MIN_CARD_WIDTH = 0.2;
const MIN_CARD_HEIGHT = 0.1;
const FLUSH_PX = 3;

type Side = "left" | "right" | "top" | "bottom";
const SIDES: readonly Side[] = ["left", "right", "bottom", "top"];

const isPhoto = (item: PictureItem) => item.kind === "photo" || item.kind === "art";
const isWords = (item: PictureItem) => (item.kind === "heading" || item.kind === "text" || item.kind === "button") && item.fill === null && item.panel === undefined && item.isStrip !== true;

function roundRect({ left, top, right, bottom }: PixelRect): PixelRect {
  return { left: Math.floor(left), top: Math.floor(top), right: Math.ceil(right), bottom: Math.ceil(bottom) };
}

const join = (a: PixelRect, b: PixelRect): PixelRect => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });
const getIsOver = (a: PixelRect, b: PixelRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/*
  The average color of one row or column of pixels.
*/
function getLine({ pixels, side, at, from, to }: { pixels: BandPixels; side: Side; at: number; from: number; to: number }): Rgb {
  const sum: Rgb = [0, 0, 0];
  let count = 0;
  for (let step = from; step < to; step += 1) {
    const color = side === "left" || side === "right" ? readPixel({ pixels, x: at, y: step }) : readPixel({ pixels, x: step, y: at });
    for (const channel of [0, 1, 2] as const) sum[channel] += color[channel];
    count += 1;
  }
  return sum.map((value) => value / Math.max(1, count)) as Rgb;
}

const getMaxGap = (a: Rgb, b: Rgb) => Math.max(...a.map((value, channel) => Math.abs(value - b[channel]!)));

const STRAY_SHARE = 0.2;

/*
  How far a whole line is from the fill. A letter can poke a little out of its
  box, so the few pixels that differ most don't count: a real edge runs along
  the whole line.
*/
function getLineGap({ pixels, side, at, from, to, fill }: { pixels: BandPixels; side: Side; at: number; from: number; to: number; fill: Rgb }): number {
  const colors = Array.from({ length: Math.max(0, to - from) }, (_, step) => (side === "left" || side === "right" ? readPixel({ pixels, x: at, y: from + step }) : readPixel({ pixels, x: from + step, y: at })));
  const kept = colors
    .map((color) => ({ color, gap: getMaxGap(color, fill) }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, Math.ceil(colors.length * (1 - STRAY_SHARE)));
  const average = ([0, 1, 2] as const).map((channel) => kept.reduce((sum, { color }) => sum + color[channel], 0) / Math.max(1, kept.length)) as Rgb;
  return getMaxGap(average, fill);
}

/*
  The stretch of a side that is safe to read: the most rows without a photo
  when going sideways, the width between the corners otherwise.
*/
function getStretch({ rect, side, photos }: { rect: PixelRect; side: Side; photos: readonly PixelRect[] }): { from: number; to: number } {
  if (side === "top" || side === "bottom") {
    const inset = (rect.right - rect.left) * 0.08;
    return { from: Math.round(rect.left + inset), to: Math.round(rect.right - inset) };
  }
  const runs: { from: number; to: number }[] = [];
  let from = rect.top;
  for (const photo of photos.filter((one) => getIsOver(one, rect)).sort((a, b) => a.top - b.top)) {
    runs.push({ from, to: photo.top - 2 });
    from = Math.max(from, photo.bottom + 2);
  }
  runs.push({ from, to: rect.bottom });
  return runs.reduce((longest, run) => (run.to - run.from > longest.to - longest.from ? run : longest));
}

/*
  Walks out from some words. Things met on the way join in, and a side ends
  where the ground changes. A photo as wide as the card is its top: its box
  is loose, so the card's own edges are measured on the rows below it.
*/
function growToCard({ start, fill, rects, photos, pixels }: { start: PixelRect; fill: Rgb; rects: readonly PixelRect[]; photos: readonly PixelRect[]; pixels: BandPixels }): PixelRect | null {
  let core = start;
  const limit = MAX_SEARCH * pixels.width;
  for (let round = 0; round <= rects.length; round += 1) {
    let isJoined = false;
    const edges: PixelRect = { ...core };
    for (const side of SIDES) {
      const isAcross = side === "left" || side === "right";
      const isOut = side === "right" || side === "bottom";
      const { from, to } = getStretch({ rect: isAcross ? core : edges, side, photos });
      if (to - from < MIN_STRETCH) return null;
      const first = isOut ? core[side] : core[side] - 1;
      const end = side === "right" ? pixels.width : side === "bottom" ? pixels.height : -1;
      let edge: number | null = null;
      for (let at = first; at !== end && Math.abs(at - first) <= limit; at += isOut ? 1 : -1) {
        const strip: PixelRect = isAcross ? { left: at, right: at + 1, top: core.top, bottom: core.bottom } : { left: edges.left, right: edges.right, top: at, bottom: at + 1 };
        const met = rects.find((other) => getIsOver(other, strip) && !(other.left >= core.left && other.right <= core.right && other.top >= core.top && other.bottom <= core.bottom));
        if (met !== undefined && side === "top" && photos.includes(met) && Math.min(met.right, edges.right) - Math.max(met.left, edges.left) >= (edges.right - edges.left) * MIN_CAP_WIDTH) {
          edge = met.top;
          break;
        }
        if (met === undefined && getLineGap({ pixels, side, at, from, to, fill }) >= MIN_EDGE) {
          /*
            A photo's box can stop just short of the photo.
          */
          const cap = side === "top" ? photos.find((photo) => photo.bottom <= at + 1 && at + 1 - photo.bottom <= MAX_CAP_GAP && Math.min(photo.right, edges.right) - Math.max(photo.left, edges.left) >= (edges.right - edges.left) * MIN_CAP_WIDTH) : undefined;
          edge = cap?.top ?? (isOut ? at : at + 1);
          break;
        }
        if (met !== undefined) {
          core = join(core, met);
          isJoined = true;
          break;
        }
      }
      if (isJoined) break;
      if (edge === null) return null;
      edges[side] = edge;
    }
    if (!isJoined) {
      return edges;
    }
  }
  return null;
}

const MIN_STRETCH = 4;
const MIN_CAP_WIDTH = 0.9;
const MAX_CAP_GAP = 8;
const MAX_TRIM = 0.03;
const MIN_PHOTO_GAP = 8;

/*
  The photo on top of a card, without the slivers of page above it and of
  card below it.
*/
function trimCap({ photo, card, fill, page, pixels }: { photo: PixelRect; card: PixelRect; fill: Rgb; page: Rgb; pixels: BandPixels }): PixelRect {
  const reach = Math.round(MAX_TRIM * pixels.width);
  const { from, to } = getStretch({ rect: card, side: "top", photos: [] });
  const find = ({ start, step, ground }: { start: number; step: 1 | -1; ground: Rgb }) => {
    const moved = Array.from({ length: reach }, (_, index) => start + index * step).find((at) => at >= 0 && at < pixels.height && getMaxGap(getLine({ pixels, side: "top", at, from, to }), ground) >= MIN_PHOTO_GAP);
    return moved ?? start;
  };
  return { left: card.left, right: card.right, top: find({ start: photo.top, step: 1, ground: page }), bottom: find({ start: photo.bottom - 1 + MAX_CAP_GAP, step: -1, ground: fill }) + 1 };
}

const MAX_BORDER_PX = 3;
const MAX_SHADOW_PX = 24;
const SHADOW_END = 1.2;

/*
  What lies just outside the edges, as distance from the page's own color.
*/
function readOutside({ rect, side, page, photos, pixels, scale }: { rect: PixelRect; side: Side; page: Rgb; photos: readonly PixelRect[]; pixels: BandPixels; scale: number }): { gaps: number[]; colors: Rgb[] } {
  const { from, to } = getStretch({ rect, side, photos });
  const isOut = side === "right" || side === "bottom";
  const first = side === "left" ? rect.left - 1 : side === "top" ? rect.top - 1 : side === "right" ? rect.right : rect.bottom;
  const colors: Rgb[] = [];
  for (let step = 0; step < MAX_SHADOW_PX * scale; step += 1) {
    const at = first + (isOut ? step : -step);
    if (at < 0 || at >= (side === "left" || side === "right" ? pixels.width : pixels.height)) break;
    colors.push(getLine({ pixels, side, at, from, to }));
  }
  return { colors, gaps: colors.map((color) => getMaxGap(color, page)) };
}

function getExtent(gaps: readonly number[]): number {
  const end = gaps.findIndex((gap) => gap < SHADOW_END);
  return end === -1 ? gaps.length : end;
}

const MIN_BORDER_GAP = 5;

function readFrame({ rect, fill, page, photos, pixels, scale }: { rect: PixelRect; fill: Rgb; page: Rgb; photos: readonly PixelRect[]; pixels: BandPixels; scale: number }): Pick<PictureCard, "border" | "shadow"> {
  /*
    A section's color can drift a little, so the page is read right under the
    card.
  */
  const under = readOutside({ rect, side: "bottom", page, photos, pixels, scale }).colors.at(-1) ?? page;
  const ground = getMaxGap(under, page) < MIN_BORDER_GAP ? under : page;
  const [left, right, bottom] = (["left", "right", "bottom"] as const).map((side) => readOutside({ rect, side, page: ground, photos, pixels, scale }));
  const sides = [left!, right!, bottom!];
  const extents = sides.map(({ gaps }) => getExtent(gaps) / scale);
  const peaks = sides.map(({ gaps }) => Math.max(0, ...gaps.slice(0, Math.ceil(2 * scale))));
  const isThin = extents.every((extent) => extent > 0 && extent <= MAX_BORDER_PX);
  if (isThin && peaks.every((peak) => peak >= MIN_BORDER_GAP)) {
    const { colors, gaps } = bottom!;
    const darkest = colors[gaps.indexOf(Math.max(...gaps.slice(0, Math.ceil(MAX_BORDER_PX * scale))))]!;
    return getMaxGap(darkest, fill) < MIN_BORDER_GAP ? { border: null, shadow: null } : { border: { size: Math.max(1, Math.round(Math.min(...extents))), color: toHexColor(darkest.map(Math.round) as Rgb) }, shadow: null };
  }
  /*
    A shadow is half as dark as its color right at the edge, and fades out
    over its blur.
  */
  const isDarker = sides.every(({ colors }) => colors.length > 0 && colors[0]!.reduce((sum, value) => sum + value, 0) < page.reduce((sum, value) => sum + value, 0));
  /*
    Next to another card two shadows run together, so the shorter side counts.
  */
  const side = Math.min(extents[0]!, extents[1]!);
  const isSoft = isDarker && extents[2]! > MAX_BORDER_PX && extents[2]! < MAX_SHADOW_PX && peaks.every((peak) => peak >= SHADOW_END);
  if (!isSoft) {
    return { border: null, shadow: null };
  }
  const y = Math.max(0, Math.min(12, Math.round(extents[2]! - side)));
  const blur = Math.max(2, Math.round(side));
  /*
    Moved down by y, that much more of the shadow shows at the bottom edge.
  */
  const share = 0.5 + 0.5 * Math.tanh((y / blur) * 1.6);
  const strength = Math.min(0.5, peaks[2]! / share / Math.max(...page, 1));
  return { border: null, shadow: { x: 0, y, blur, color: `rgba(0,0,0,${Math.max(0.03, Math.round(strength * 100) / 100)})` } };
}

const MAX_RADIUS_PX = 40;

/*
  How far in the fill starts on the last rows tells how round the bottom
  corners are.
*/
function readRadius({ rect, fill, border, pixels, scale }: { rect: PixelRect; fill: Rgb; border: PictureCard["border"]; pixels: BandPixels; scale: number }): number {
  const reach = Math.round(Math.min(MAX_RADIUS_PX * scale, (rect.right - rect.left) / 3, (rect.bottom - rect.top) / 2));
  const getInset = ({ depth, isLeft }: { depth: number; isLeft: boolean }) => {
    const colorAt = (step: number) => readPixel({ pixels, x: isLeft ? rect.left + step : rect.right - 1 - step, y: rect.bottom - 1 - depth });
    if (border !== null) {
      /*
        The page outside an outline can have the card's own color, so the line
        itself is followed.
      */
      const line = toRgb(border.color);
      return 1 + Array.from({ length: reach }, (_, step) => step).findLastIndex((step) => getMaxGap(colorAt(step), line) < getMaxGap(colorAt(step), fill));
    }
    const found = Array.from({ length: reach }, (_, step) => step).find((step) => [0, 1, 2].every((more) => getMaxGap(colorAt(Math.min(reach, step + more)), fill) < MIN_EDGE));
    return found ?? reach;
  };
  const depths = [1, 2, 3, 4, 6].map((depth) => Math.round(depth * scale)).filter((depth) => depth < reach);
  const guess = (isLeft: boolean) => {
    const insets = depths.map((depth) => ({ depth: depth + 0.5, inset: getInset({ depth, isLeft }) }));
    const getMiss = (radius: number) => insets.reduce((sum, { depth, inset }) => sum + Math.abs((depth >= radius ? 0 : radius - Math.sqrt(radius ** 2 - (radius - depth) ** 2)) - inset), 0);
    return Array.from({ length: reach + 1 }, (_, radius) => radius).sort((a, b) => getMiss(a) - getMiss(b))[0]!;
  };
  return Math.round(Math.min(guess(true), guess(false)) / scale) + (border?.size ?? 0);
}

export function findCards({ items, pixels, background }: { items: readonly PictureItem[]; pixels: BandPixels; background: string }): { items: PictureItem[]; cards: PictureCard[] } {
  const page = toRgb(background);
  const scale = pixels.width / EMAIL_WIDTH_PX;
  const rects = items.map((item) => roundRect(toPixelRect({ box: item.box, pixels })));
  const photos = rects.filter((_, index) => isPhoto(items[index]!));
  const cards: { rect: PixelRect; card: PictureCard }[] = [];
  const trimmed = new Map<PictureItem, PictureItem>();
  const toBox = ({ left, top, right, bottom }: PixelRect): PictureBox => ({ x: left / pixels.width, y: top / pixels.height, width: (right - left) / pixels.width, height: (bottom - top) / pixels.height });
  items.forEach((item, index) => {
    const start = rects[index]!;
    if (!isWords(item) || cards.some(({ rect }) => getIsOver(rect, start))) {
      return;
    }
    const colors: Rgb[] = [];
    for (let y = start.top; y < Math.min(pixels.height, start.bottom); y += 2) {
      for (let x = start.left; x < Math.min(pixels.width, start.right); x += 2) colors.push(readPixel({ pixels, x, y }));
    }
    const fill = getCommonColor({ colors });
    const grown = fill === null ? null : growToCard({ start, fill, rects, photos, pixels });
    if (fill === null || grown === null) {
      return;
    }
    const capIndex = rects.findIndex((other, at) => items[at]!.kind === "photo" && other.top === grown.top && getIsOver(other, grown) && Math.min(other.right, grown.right) - Math.max(other.left, grown.left) >= (grown.right - grown.left) * MIN_CAP_WIDTH);
    const cap = capIndex === -1 ? null : trimCap({ photo: rects[capIndex]!, card: grown, fill, page, pixels });
    const rect = cap === null ? grown : { ...grown, top: cap.top };
    const [width, height] = [rect.right - rect.left, rect.bottom - rect.top];
    const isOnPage = rect.left > FLUSH_PX * scale && rect.right < pixels.width - FLUSH_PX * scale;
    if (!isOnPage || width < MIN_CARD_WIDTH * pixels.width || height < MIN_CARD_HEIGHT * pixels.width || cards.some((other) => getIsOver(other.rect, rect))) {
      return;
    }
    const { border, shadow } = readFrame({ rect, fill, page, photos, pixels, scale });
    if (border === null && shadow === null && getColorDistance(fill, page) < MIN_EDGE * 2) {
      return;
    }
    if (cap !== null) {
      trimmed.set(items[capIndex]!, { ...items[capIndex]!, box: toBox(cap), radius: 0 });
    }
    const outline = (border?.size ?? 0) * scale;
    const outer = { left: rect.left - outline, right: rect.right + outline, top: rect.top - outline, bottom: rect.bottom + outline };
    cards.push({
      rect,
      card: {
        box: toBox(outer),
        fill: toHexColor(fill),
        radius: readRadius({ rect, fill, border, pixels, scale }),
        border,
        shadow,
      },
    });
  });
  return { items: items.map((item) => trimmed.get(item) ?? item), cards: cards.map(({ card }) => card) };
}

/*
  True when the item stands on the card.
*/
export function getIsOnCard({ box, card }: { box: PictureBox; card: PictureCard }): boolean {
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  return x > card.box.x && x < card.box.x + card.box.width && y > card.box.y && y < card.box.y + card.box.height;
}
