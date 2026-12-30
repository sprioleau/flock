import type { PictureCard } from "./cards";
import type { PictureItem } from "./reading";

/*
  Where things sit, worked out from the boxes alone. The model names columns
  unreliably, but its boxes are good enough to tell what is side by side.
*/

export interface PlacedItem {
  item: PictureItem;
  /*
    In email pixels, from the band's top left corner.
  */
  left: number;
  top: number;
  right: number;
  bottom: number;
  /*
    Set for a card, which is laid out as one thing. `item` is then its first.
  */
  card?: { style: PictureCard; items: PlacedItem[] };
}

/*
  An item with its line to itself, or columns that each stack groups of
  their own.
*/
export type LayoutGroup = { kind: "single"; placed: PlacedItem } | { kind: "row"; columns: PlacedItem[][] };

/*
  Boxes that touch by this much still count as apart.
*/
const TOUCH_PX = 6;

function split({ items, start, end }: { items: readonly PlacedItem[]; start: "left" | "top"; end: "right" | "bottom" }): PlacedItem[][] {
  const runs: PlacedItem[][] = [];
  let reach = -Infinity;
  for (const placed of [...items].sort((a, b) => a[start] - b[start])) {
    const slack = Math.min(TOUCH_PX, (placed[end] - placed[start]) / 4);
    if (runs.length === 0 || placed[start] < reach - slack) {
      (runs.at(-1) ?? runs[runs.push([]) - 1]!).push(placed);
    } else {
      runs.push([placed]);
    }
    reach = Math.max(reach, placed[end]);
  }
  return runs;
}

const splitDown = (items: readonly PlacedItem[]) => split({ items, start: "top", end: "bottom" });
const splitAcross = (items: readonly PlacedItem[]) => split({ items, start: "left", end: "right" });

export function groupItems(items: readonly PlacedItem[]): LayoutGroup[] {
  /*
    Lines that share a gutter are one row of columns, so a photo and the
    name under it stay together.
  */
  const lines: PlacedItem[][] = [];
  for (const line of splitDown(items)) {
    const above = lines.at(-1);
    const isCards = [...(above ?? []), ...line].some((placed) => placed.card !== undefined);
    if (above !== undefined && !isCards && splitAcross(above).length > 1 && splitAcross(line).length > 1 && splitAcross([...above, ...line]).length > 1) {
      above.push(...line);
    } else {
      lines.push(line);
    }
  }
  return lines.flatMap((line): LayoutGroup[] => {
    const columns = splitAcross(line);
    return columns.length > 1 ? [{ kind: "row", columns }] : [...line].sort((a, b) => a.top - b.top).map((placed) => ({ kind: "single", placed }));
  });
}

/*
  Side gaps this close, as a share of the frame, count as even.
*/
const EVEN_SHARE = 0.04;

/*
  The side an item leans to inside its frame, or center when it sits even.
*/
export function getLean({ placed, frame }: { placed: Pick<PlacedItem, "left" | "right">; frame: { left: number; right: number } }): "left" | "center" | "right" {
  const before = placed.left - frame.left;
  const after = frame.right - placed.right;
  return Math.abs(before - after) <= (frame.right - frame.left) * EVEN_SHARE ? "center" : before < after ? "left" : "right";
}

const LINE_HEIGHT = 1.5;

/*
  Boxes around long copy come back too short, which would leave a hole under
  it. Its own lines say how tall it is, up to whatever comes next.
*/
export function stretchCopy({ items, height }: { items: readonly PlacedItem[]; height: number }): PlacedItem[] {
  return items.map((placed) => {
    const { item, left, right, top, bottom } = placed;
    if (item.kind !== "text" || item.isMeasured === true || item.size === null || !item.words.includes("\n")) {
      return placed;
    }
    const wanted = top + item.words.split("\n").length * item.size * LINE_HEIGHT;
    const limit = Math.min(height, ...items.filter((other) => other !== placed && other.top >= bottom - TOUCH_PX && other.left < right && other.right > left).map((other) => other.top));
    return { ...placed, bottom: Math.max(bottom, Math.min(wanted, limit)) };
  });
}

/*
  An average letter's width as a share of the text size.
*/
const LETTER_WIDTH = 0.49;
const MIN_TEXT_SIZE = 11;
/*
  A box shorter than this many text sizes holds one line.
*/
const ONE_LINE_SIZES = 1.9;

/*
  A single line that would need shrinking past this wraps instead: its box
  came back too short.
*/
const MIN_FIT = 0.7;

function getFittingSize({ item, left, right }: PlacedItem): number {
  const longest = Math.max(...item.words.replace(/\*\*/g, "").split("\n").map((line) => line.length));
  return Math.round((right - left) / (longest * LETTER_WIDTH));
}

export function getIsOneLine(placed: PlacedItem): boolean {
  const { item, top, bottom } = placed;
  const size = item.size ?? 16;
  return !item.words.includes("\n") && (item.kind === "button" || (bottom - top < size * ONE_LINE_SIZES && getFittingSize(placed) >= size * MIN_FIT));
}

/*
  Capitals and digits run wider and stand shorter than mixed text.
*/
const CAPITAL_WIDTH = 0.66;
const CAPITAL_HEIGHT = 0.72;

/*
  A line of only capitals and digits, such as "30% OFF", fills its box, so a
  size read too small shows.
*/
function growCapitals(placed: PlacedItem): PlacedItem {
  const { item, left, right, top, bottom } = placed;
  if (item.isMeasured === true || item.kind !== "heading" || item.size === null || /\p{Ll}|\n/u.test(item.words) || !getIsOneLine(placed)) {
    return placed;
  }
  const size = Math.floor(Math.min((right - left) / (item.words.length * CAPITAL_WIDTH), (bottom - top) / CAPITAL_HEIGHT));
  return size <= item.size ? placed : { ...placed, item: { ...item, size } };
}

/*
  Text sizes come back too large more often than box widths come back wrong,
  so a line that could not have fit its box is set smaller.
*/
export function fitSize(placed: PlacedItem): PlacedItem {
  const { item } = placed;
  const isPlainWords = item.kind === "heading" || item.kind === "text" || (item.kind === "button" && item.fill === null);
  if (item.isMeasured === true || !isPlainWords || item.size === null || !(item.words.includes("\n") || getIsOneLine(placed))) {
    return placed;
  }
  const size = Math.max(MIN_TEXT_SIZE, Math.round(item.size * 0.6), Math.min(item.size, getFittingSize(placed)));
  return size >= item.size ? placed : { ...placed, item: { ...item, size } };
}

/*
  Lines that were read at one size stay at one size: single lines within a
  band, so a price matches the name beside it, and copy with line breaks
  across the whole email, so a paragraph cut in two still matches.
*/
export function matchSizes(readBands: readonly (readonly PlacedItem[])[]): PlacedItem[][] {
  const bands = readBands.map((items) => items.map(growCapitals));
  const fitted = bands.map((items) => items.map(fitSize));
  const getKey = (placed: PlacedItem, bandIndex: number) => {
    const { item } = placed;
    if (item.isMeasured === true) return null;
    const isCopy = item.words.includes("\n");
    return (isCopy || getIsOneLine(placed)) && (item.kind === "text" || item.kind === "heading") ? [isCopy ? "all" : bandIndex, item.kind, item.size, item.isBold, item.font].join("|") : null;
  };
  const sizes = new Map<string, number>();
  bands.forEach((items, bandIndex) =>
    items.forEach((placed, index) => {
      const key = getKey(placed, bandIndex);
      const size = fitted[bandIndex]![index]!.item.size;
      if (key !== null && size !== null) {
        sizes.set(key, Math.min(size, sizes.get(key) ?? size));
      }
    }),
  );
  return bands.map((items, bandIndex) => items.map((placed) => ({ ...placed, item: { ...placed.item, size: sizes.get(getKey(placed, bandIndex) ?? "") ?? placed.item.size } })));
}

/*
  A label too long for its box was set on more than one line.
*/
export function breakLabel({ words, size, room }: { words: string; size: number; room: number }): string {
  const lineCount = Math.ceil((words.length * size * LETTER_WIDTH) / Math.max(size, room));
  if (words.includes("\n") || lineCount < 2) {
    return words;
  }
  const wanted = words.length / lineCount;
  const lines = [""];
  for (const word of words.split(" ")) {
    const line = lines.at(-1)!;
    if (line !== "" && lines.length < lineCount && line.length + word.length / 2 > wanted) {
      lines.push(word);
    } else {
      lines[lines.length - 1] = line === "" ? word : `${line} ${word}`;
    }
  }
  return lines.join("\n");
}

const MAX_CARD_DRIFT_PX = 5;
const MAX_LINE_DRIFT = 0.35;

function getMedian(values: readonly number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
}

/*
  Cards in one row are drawn alike, so small differences between them are
  only measuring noise: corners, shadows, the left edge of their words and
  the line spacing of the same type.
*/
export function evenOutCards(cards: readonly PlacedItem[]): PlacedItem[] {
  const [first] = cards;
  const styles = cards.map(({ card }) => card!.style);
  const isAlike = styles.every(({ border, shadow }) => (border === null) === (styles[0]!.border === null) && (shadow === null) === (styles[0]!.shadow === null) && Math.abs((shadow?.blur ?? 0) - (styles[0]!.shadow?.blur ?? 0)) <= MAX_CARD_DRIFT_PX);
  const words = cards.flatMap(({ card }) => card!.items.filter(({ item }) => item.kind === "text"));
  const settleLines = (placed: PlacedItem): PlacedItem => {
    const { item, top, bottom } = placed;
    if (item.kind !== "text" || item.lineHeight === undefined || item.size === null) {
      return placed;
    }
    const alike = words.flatMap(({ item: other }) => (other.lineHeight !== undefined && other.size === item.size && other.isBold === item.isBold && Math.abs(other.lineHeight - item.lineHeight!) < MAX_LINE_DRIFT ? [other.lineHeight] : []));
    const lineHeight = Math.max(item.lineHeight, ...alike);
    const count = Math.max(1, Math.round((bottom - top) / (item.size * item.lineHeight)));
    return { ...placed, bottom: bottom + (lineHeight - item.lineHeight) * item.size * count, item: { ...item, lineHeight } };
  };
  return cards.map((placed): PlacedItem => {
    const { style, items } = placed.card!;
    const lefts = items.filter(({ item }) => item.align === "left" && (item.kind === "text" || item.kind === "heading")).map(({ left }) => left);
    const left = lefts.length === 0 || Math.max(...lefts) - Math.min(...lefts) > MAX_CARD_DRIFT_PX ? null : getMedian(lefts);
    return {
      ...placed,
      card: {
        style: isAlike ? { ...style, border: first!.card!.style.border, shadow: first!.card!.style.shadow, radius: Math.min(...styles.map(({ radius }) => radius)) } : style,
        items: items.map((one) => settleLines(left !== null && lefts.includes(one.left) && (one.item.kind === "text" || one.item.kind === "heading") ? { ...one, left } : one)),
      },
    };
  });
}
