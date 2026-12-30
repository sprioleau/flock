import { EMAIL_WIDTH_PX } from "./email-width";
import { findInk, getColorDistance, insetRect, toRgb } from "./ink";
import type { PictureItem } from "./reading";
import type { BandPixels } from "./tidy";
import { toPixelRect } from "./tilted-panels";

/*
  Repairs boxes the model drew too flat or around too much, before anything
  else relies on them.
*/

const FULL_WIDTH = 0.97;
const LINE_HEIGHT = 1.3;
const MAX_CLEARANCE = 0.15;
const MAX_ROUND_WIDTH = 0.3;
const MAX_SQUASH = 0.9;

/*
  A round portrait is as tall as it is wide, and words are at least a line
  high. Their middle is where the model says, even when the box is too flat.
*/
function getReach({ item, pixels }: { item: PictureItem; pixels: BandPixels }): { top: number; bottom: number } {
  const middle = item.box.y + item.box.height / 2;
  const isWords = item.kind === "text" || item.kind === "heading";
  const least = getIsRound({ item, pixels }) ? (item.box.width * pixels.width) / pixels.height : isWords ? ((item.size ?? 0) * LINE_HEIGHT * pixels.width) / EMAIL_WIDTH_PX / pixels.height : 0;
  const height = Math.max(item.box.height, least);
  return { top: Math.max(0, middle - height / 2), bottom: Math.min(1, middle + height / 2) };
}

function getIsRound({ item, pixels }: { item: PictureItem; pixels: BandPixels }): boolean {
  return item.kind === "photo" && item.box.width < MAX_ROUND_WIDTH && item.radius * 2 >= item.box.width * EMAIL_WIDTH_PX && item.box.height * pixels.height < item.box.width * pixels.width;
}

/*
  A portrait and a title often lie across the top edge of a video. The video
  then starts below them, and the strip behind them becomes the section's
  background.
*/
export function settleBoxes({ items, pixels }: { items: readonly PictureItem[]; pixels: BandPixels }): PictureItem[] {
  const round = items.map((item) => {
    if (!getIsRound({ item, pixels }) || item.box.height * pixels.height > item.box.width * pixels.width * MAX_SQUASH) {
      return item;
    }
    const { top, bottom } = getReach({ item, pixels });
    return { ...item, box: { ...item.box, y: top, height: bottom - top } };
  });
  return round.map((item) => {
    if (item.kind !== "photo" || item.box.width < FULL_WIDTH) {
      return item;
    }
    const across = round
      .filter((other) => other !== item && other.box.width < FULL_WIDTH && other.panel === undefined && other.fill === null && other.box.y + other.box.height / 2 < item.box.y)
      .map((other) => getReach({ item: other, pixels }).bottom)
      .filter((bottom) => bottom > item.box.y && ((bottom - item.box.y) * pixels.height) / pixels.width < MAX_CLEARANCE);
    const end = item.box.y + item.box.height;
    const top = Math.max(item.box.y, ...across);
    return top >= end ? item : { ...item, box: { ...item.box, y: top, height: end - top } };
  });
}

const MIN_SIGN_SIZE = 30;
const MIN_SHAPE_DISTANCE = 40;

/*
  Large words straight on the section are at times read as a button in the
  section's own color. No shape is drawn, so they are a headline.
*/
export function settleSign({ item, pixels, background }: { item: PictureItem; pixels: BandPixels; background: string | null }): PictureItem {
  if (item.kind !== "button" || item.fill === null || background === null || (item.size ?? 0) < MIN_SIGN_SIZE) {
    return item;
  }
  const ink = findInk({ pixels, rect: insetRect(toPixelRect({ box: item.box, pixels })) });
  const isBare = ink !== null && [ink.ground, ink.color].some((color) => getColorDistance(color, toRgb(background)) < MIN_SHAPE_DISTANCE && getColorDistance(color, toRgb(item.fill!)) < MIN_SHAPE_DISTANCE * 2);
  return isBare ? { ...item, kind: "heading", fill: null, radius: 0 } : item;
}

const MAX_SMALL_HEIGHT = 0.6;
const MAX_SMALL_WIDTH = 0.6;
const MIN_LINE_GAP = 0.15;

/*
  A small line under a headline is at times read as the headline's last line.
  It is far lower than the rest and its letters are far narrower.
*/
export function splitHeading({ item, items, pixels }: { item: PictureItem; items: readonly PictureItem[]; pixels: BandPixels }): PictureItem[] {
  const lines = item.words.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  if (item.kind !== "heading" || item.size === null || item.fill !== null || item.panel !== undefined || lines.length < 2) {
    return [item];
  }
  const box = toPixelRect({ box: item.box, pixels });
  const size = (item.size * pixels.width) / EMAIL_WIDTH_PX;
  const under = items.filter((other) => other !== item && other.box.y >= item.box.y + item.box.height / 2 && other.box.x < item.box.x + item.box.width && other.box.x + other.box.width > item.box.x).map((other) => other.box.y * pixels.height);
  const bottom = Math.min(pixels.height, box.bottom + size * 1.5, ...under);
  const ink = findInk({ pixels, rect: { left: box.left, right: box.right, top: Math.max(0, box.top), bottom } });
  if (ink === null) {
    return [item];
  }
  const rows = new Map<number, { left: number; right: number }>();
  for (const { x, y } of ink.points) {
    const row = rows.get(y);
    rows.set(y, { left: Math.min(x, row?.left ?? x), right: Math.max(x, row?.right ?? x) });
  }
  const runs: { from: number; to: number; left: number; right: number }[] = [];
  for (const [y, { left, right }] of [...rows].sort((a, b) => a[0] - b[0])) {
    const last = runs.at(-1);
    if (last !== undefined && y - last.to <= 1) Object.assign(last, { to: y, left: Math.min(last.left, left), right: Math.max(last.right, right) });
    else runs.push({ from: y, to: y, left, right });
  }
  const [above, small] = [runs.at(-2), runs.at(-1)];
  /*
    Ink that runs on past the last row is the top of something else.
  */
  if (above === undefined || small === undefined || small.to >= Math.floor(bottom) - 1) {
    return [item];
  }
  const getLetterWidth = ({ run, words }: { run: { left: number; right: number }; words: string }) => (run.right - run.left) / words.length;
  const height = small.to - small.from + 1;
  const longest = lines.slice(0, -1).reduce((a, b) => (b.length > a.length ? b : a));
  const big = runs.slice(0, -1).reduce((a, b) => (b.right - b.left > a.right - a.left ? b : a));
  const isSmall = height < size * MAX_SMALL_HEIGHT && small.from - above.to > size * MIN_LINE_GAP && getLetterWidth({ run: small, words: lines.at(-1)! }) < getLetterWidth({ run: big, words: longest }) * MAX_SMALL_WIDTH;
  if (!isSmall) {
    return [item];
  }
  const middle = (above.to + small.from) / 2 / pixels.height;
  return [
    { ...item, words: lines.slice(0, -1).join("\n"), box: { ...item.box, height: middle - item.box.y } },
    {
      ...item,
      kind: "text",
      words: lines.at(-1)!,
      size: Math.round((height * EMAIL_WIDTH_PX) / pixels.width),
      isBold: false,
      font: "sans",
      webFont: null,
      box: { x: small.left / pixels.width, y: small.from / pixels.height, width: (small.right - small.left + 1) / pixels.width, height: height / pixels.height },
    },
  ];
}
