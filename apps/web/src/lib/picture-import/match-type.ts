import "server-only";
import sharp from "sharp";
import { createGraphicFontFace, type GraphicFontFace } from "@/lib/graphics/font-face";
import { loadGraphicFontFile } from "@/lib/graphics/fonts-server";
import { EMAIL_WIDTH_PX } from "./email-width";
import { breakToLines, fromFrame, getColorDistance, getInkShare, insetRect, readPixel, type Frame, type InkLine } from "./ink";
import type { BandReading, PictureItem } from "./reading";
import { findMarker, findTextLines, stripMarker, toPixelRect } from "./tilted-panels";
import type { BandPixels } from "./tidy";

/*
  The model guesses the font and size by eye. Here the same words are set in
  each likely font and laid over the letters in the picture: the closest
  match gives the family, the weight, the size and where the lines break.
*/

const COMMON_FONTS = ["Inter", "DM Sans", "Poppins", "Outfit", "Jost", "Figtree", "Plus Jakarta Sans", "Montserrat", "Urbanist", "Manrope", "Playfair Display", "Lora"] as const;
const SERIF_FONTS: readonly string[] = ["Playfair Display", "Lora"];
const getIsSerif = (family: string) => SERIF_FONTS.includes(family);
const DEFAULT_FAMILY = "Inter";
const WEIGHTS = [400, 500, 600, 700] as const;
const SAMPLE_HEIGHT = 44;
/*
  Another font has to match this much better before it replaces the one the
  model named.
*/
const MIN_GAIN = { large: 0.95, small: 0.93 } as const;
const MAX_SAMPLES = 2;

const MAX_SAMPLE_CHANGE = 1.35;

interface Sample {
  /*
    The size the model read, in px of the picture.
  */
  readSize: number;
  text: string;
  lines: string[];
  line: InkLine;
  allLines: InkLine[];
  isUnderlined: boolean;
  frame: Frame;
  pixels: BandPixels;
  ground: [number, number, number];
  color: [number, number, number];
}

const cleanWords = (item: PictureItem) => item.words.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();

export type LoadFace = (args: { family: string; weight: number }) => Promise<GraphicFontFace | null>;

export function createFaceLoader(): LoadFace {
  const faces = new Map<string, Promise<GraphicFontFace | null>>();
  return ({ family, weight }) => {
    const key = `${family}|${weight}`;
    const known = faces.get(key);
    if (known !== undefined) {
      return known;
    }
    const loading = loadGraphicFontFile({ font: { family }, weight }).then((file) => (file === null ? null : createGraphicFontFace(file)));
    faces.set(key, loading);
    return loading;
  };
}

/*
  How far a line may sit outside its box, as a share of the type size.
*/
const LINE_SLACK = 0.5;
const MAX_OVERRUN = 0.15;
const MAX_END_DRIFT = 0.25;

function findSample({ entry, face }: { entry: Entry; face: GraphicFontFace }): Sample | null {
  const found = findSampleIn({ entry, face });
  const { item, floor } = entry;
  /*
    A box that stops too early cuts off the last lines, and then the words
    don't fit the ones that are left.
  */
  const lineCount = item.words.trim().split(/\s*\n\s*/).length;
  if (item.kind === "heading" && item.fill === null && item.tilt === undefined && floor !== undefined && lineCount > 1 && (found?.lines.length ?? 0) < lineCount) {
    const height = Math.min(floor - item.box.y, (lineCount * MAX_HEADING_PITCH * (item.size ?? 16) * entry.pixels.width) / EMAIL_WIDTH_PX / entry.pixels.height);
    const whole = height <= item.box.height ? null : findSampleIn({ entry: { ...entry, item: { ...item, box: { ...item.box, height } } }, face });
    return whole !== null && whole.lines.length === lineCount ? whole : found;
  }
  const isShort = item.kind === "text" && item.fill === null && item.tilt === undefined && floor !== undefined && floor > item.box.y + item.box.height;
  if (!isShort || cleanWords(item).split(" ").length < MIN_COPY_WORDS) {
    return found;
  }
  const taller = findSampleIn({ entry: { ...entry, item: { ...item, box: { ...item.box, height: floor - item.box.y } } }, face });
  return taller !== null && taller.lines.length > (found?.lines.length ?? 0) && getUnevenness({ sample: taller, face }) < (found === null ? MAX_UNEVEN : getUnevenness({ sample: found, face }) * 0.75) ? taller : found;
}

const MIN_COPY_WORDS = 12;
const MAX_HEADING_PITCH = 1.5;
const MAX_UNEVEN = 0.12;

/*
  Lines of one size are all as wide as their words. Words shared out over the
  wrong lines are not.
*/
function getUnevenness({ sample, face }: { sample: Sample; face: GraphicFontFace }): number {
  const sizes = sample.lines.map((text, index) => (sample.allLines[index]!.right - sample.allLines[index]!.left) / face.measure({ text, size: 100, tracking: 0 }));
  const usual = getMedian(sizes);
  return sizes.reduce((sum, size) => sum + Math.abs(size - usual), 0) / sizes.length / usual;
}

function findSampleIn({ entry: { item, pixels, behind = null, rivals = [] }, face }: { entry: Entry; face: GraphicFontFace }): Sample | null {
  const size = ((item.size ?? 16) * pixels.width) / EMAIL_WIDTH_PX;
  const box = toPixelRect({ box: item.box, pixels });
  const frame: Frame = { degrees: item.tilt ?? 0, center: { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 } };
  const found = findTextLines({ item, frame, pixels, size, within: item.fill === null && item.outline === undefined ? null : insetRect(box), behind });
  if (found === null) {
    return null;
  }
  /*
    A ring before the words of a tilted tag is not one of its letters.
  */
  const marker = item.tilt === undefined || item.fill === null ? null : findMarker({ item, line: found.lines[0]!, frame, pixels, ground: found.ground, size });
  if (marker !== null) found.lines[0] = { ...found.lines[0]!, left: marker.textLeft };
  const words = marker === null ? cleanWords(item) : stripMarker(cleanWords(item));
  const measure = (text: string) => face.measure({ text, size: 100, tracking: 0 });
  const getMiss = ({ line, top, bottom }: { line: InkLine; top: number; bottom: number }) => {
    const middle = fromFrame({ frame, u: 0, v: line.middle }).y;
    return Math.max(0, top - middle, middle - bottom);
  };
  const near = found.lines.filter((line) => getMiss({ line, ...box }) < size * LINE_SLACK && rivals.every((rival) => getMiss({ line, ...rival }) >= getMiss({ line, ...box })));
  const split = (some: readonly InkLine[]) => breakToLines({ words, widths: some.map((line) => line.right - line.left), measure });
  /*
    Boxes that all sit high hold the line above, or none at all. The line
    above runs on past both sides of the box, and the right one starts and
    ends where the box does.
  */
  const reach = (box.right - box.left) / 2;
  const within = near.filter((line) => line.left > -reach - size * MAX_OVERRUN || line.right < reach + size * MAX_OVERRUN);
  const alike = found.lines.filter((line) => getMiss({ line, ...box }) < size && Math.abs(line.left + reach) < size * MAX_END_DRIFT && Math.abs(line.right - reach) < size * MAX_END_DRIFT);
  const inside = [near, within, alike.slice(0, 1)].find((some) => split(some) !== null) ?? near;
  const lines = split(inside);
  if (lines === null) {
    return null;
  }
  const widths = inside.map((line) => line.right - line.left);
  const longest = widths.indexOf(Math.max(...widths));
  return { readSize: size, text: lines[longest]!, lines, line: inside[longest]!, allLines: inside, isUnderlined: found.isUnderlined, frame, pixels, ground: found.ground, color: found.color };
}

const UP_SHARE = 1.05;
const DOWN_SHARE = 0.35;

/*
  One line of the picture as a small strip of ink, on the same grid for every
  font it is compared with.
*/
function readStrip({ sample, reference }: { sample: Sample; reference: number }): { ink: Float32Array; width: number; height: number; perPixel: number } {
  const { line, frame, pixels, ground, color } = sample;
  const perPixel = (reference * (UP_SHARE + DOWN_SHARE)) / SAMPLE_HEIGHT;
  const width = Math.min(1600, Math.max(8, Math.round((line.right - line.left) / perPixel)));
  const ink = new Float32Array(width * SAMPLE_HEIGHT);
  for (let y = 0; y < SAMPLE_HEIGHT; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = fromFrame({ frame, u: line.left + (x + 0.5) * perPixel, v: line.baseline - reference * UP_SHARE + (y + 0.5) * perPixel });
      const [px, py] = [Math.floor(at.x), Math.floor(at.y)];
      if (px < 0 || py < 0 || px >= pixels.width || py >= pixels.height) continue;
      ink[y * width + x] = getInkShare({ color: readPixel({ pixels, x: px, y: py }), ground, ink: color });
    }
  }
  return { ink, width, height: SAMPLE_HEIGHT, perPixel };
}

type Strip = ReturnType<typeof readStrip>;

/*
  Where each word starts and ends: the widest gaps are the spaces.
*/
function findWordSpans({ strip, count }: { strip: Strip; count: number }): { from: number; to: number }[] | null {
  const runs: { from: number; to: number }[] = [];
  for (let x = 0; x < strip.width; x += 1) {
    const isInk = Array.from({ length: strip.height }, (_, y) => strip.ink[y * strip.width + x]!).some((value) => value > 0.35);
    if (!isInk) continue;
    const last = runs.at(-1);
    if (last !== undefined && last.to === x) last.to = x + 1;
    else runs.push({ from: x, to: x + 1 });
  }
  if (runs.length < count) {
    return null;
  }
  const spaces = runs
    .slice(1)
    .map((run, index) => ({ at: index + 1, gap: run.from - runs[index]!.to }))
    .sort((left, right) => right.gap - left.gap)
    .slice(0, count - 1)
    .map(({ at }) => at)
    .sort((left, right) => left - right);
  const starts = [0, ...spaces];
  return starts.map((start, index) => ({ from: runs[start]!.from, to: runs[(starts[index + 1] ?? runs.length) - 1]!.to }));
}

const MAX_SHIFT = 2;
const SPREAD_WEIGHT = 1;

/*
  Words are laid over their own ink one by one, so a font is judged on the
  shape of its letters and not on how its spacing adds up along the line.
*/
async function getMismatch({ sample, face, strip, reference }: { sample: Sample; face: GraphicFontFace; strip: Strip; reference: number }): Promise<{ mismatch: number; ink: number }> {
  const words = sample.text.split(" ");
  const spans = findWordSpans({ strip, count: words.length }) ?? null;
  const pieces = spans === null ? [{ text: sample.text, from: 0, to: strip.width }] : words.map((text, index) => ({ text, ...spans[index]! }));
  const measure = (text: string) => face.measure({ text, size: 100, tracking: 0 });
  /*
    The spans start and end on ink, so the room around the outer letters
    doesn't count.
  */
  const measureInk = (text: string) => measure(text) - face.getLeadingSpace(text, 100) - face.getTrailingSpace(text, 100);
  const size = (pieces.reduce((sum, { from, to }) => sum + to - from, 0) / pieces.reduce((sum, { text }) => sum + measureInk(text), 0)) * 100;
  const path = pieces.map(({ text, from }) => face.draw({ text, x: from - face.getLeadingSpace(text, size), y: (reference * UP_SHARE) / strip.perPixel, size, tracking: 0 })).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${strip.width}" height="${strip.height}"><rect width="100%" height="100%" fill="#000"/><path d="${path}" fill="#fff"/></svg>`;
  const { data, info } = await sharp(Buffer.from(svg)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const drawn = Float32Array.from({ length: strip.width * strip.height }, (_, index) => data[index * info.channels]! / 255);
  const getApart = (shift: number) => {
    let [apart, all] = [0, 0];
    for (let y = 0; y < strip.height; y += 1) {
      for (let x = 0; x < strip.width; x += 1) {
        const from = y + shift;
        const other = from < 0 || from >= strip.height ? 0 : drawn[from * strip.width + x]!;
        const value = strip.ink[y * strip.width + x]!;
        apart += Math.abs(value - other);
        all += value + other;
      }
    }
    return all === 0 ? 1 : apart / all;
  };
  const sum = (values: Float32Array) => values.reduce((total, value) => total + value, 0);
  /*
    Fonts also differ in how wide they set their spaces.
  */
  const spread = Math.abs(Math.log((measure(sample.text) * size) / 100 / strip.width));
  return { mismatch: Math.min(...Array.from({ length: MAX_SHIFT * 2 + 1 }, (_, step) => getApart(step - MAX_SHIFT))) + spread * SPREAD_WEIGHT, ink: sum(strip.ink) / Math.max(1, sum(drawn)) };
}

const isType = (item: PictureItem) => item.kind === "heading" || item.kind === "text" || item.kind === "label" || item.kind === "button";
/*
  Weight is easy to see in letters this large.
*/
const LARGE_SIZE = 24;
const getIsLarge = (item: PictureItem) => item.kind === "heading" || (item.size ?? 0) >= LARGE_SIZE;
const getStyle = (item: PictureItem) => [item.webFont, item.font, item.isBold, item.kind === "heading" ? "heading" : item.kind === "text" ? "text" : item.fill === null ? "link" : "shape", getIsLarge(item)].join("|");

const SMALL_REGULAR_INK = 0.82;
const SMALL_BOLD_INK = 1.45;

interface Entry {
  item: PictureItem;
  pixels: BandPixels;
  /*
    The section's color, for words that sit straight on it.
  */
  behind?: string | null;
  /*
    The words above and below, which keep the lines nearest to them, and
    where the next thing down starts.
  */
  rivals?: { top: number; bottom: number }[];
  floor?: number;
}

interface Rating {
  item: PictureItem;
  named: string;
  letters: number;
  families: Map<string, number>;
  rateWeights: (family: string) => Promise<{ family: string; weight: number; mismatch: number; ink: number }[]>;
}

/*
  How well each likely font fits one style of type in the picture.
*/
async function rateFaces({ entries, loadFace }: { entries: readonly Entry[]; loadFace: LoadFace }): Promise<Rating | null> {
  const [{ item }] = entries as [Entry];
  const named = item.webFont ?? DEFAULT_FAMILY;
  const start = await loadFace({ family: named, weight: item.isBold ? 700 : 400 });
  if (start === null) {
    return null;
  }
  const samples = entries
    .flatMap((entry) => findSample({ entry, face: start }) ?? [])
    .filter((sample) => sample.text.length >= 4 && start.canDraw(sample.text))
    /*
      Letters far from the size they were read at are lines taken for others.
    */
    .filter((sample) => {
      const fitted = ((sample.line.right - sample.line.left) / start.measure({ text: sample.text, size: 100, tracking: 0 })) * 100;
      return fitted < sample.readSize * MAX_SAMPLE_CHANGE && fitted > sample.readSize / MAX_SAMPLE_CHANGE;
    })
    .sort((a, b) => b.text.length * (b.line.right - b.line.left) - a.text.length * (a.line.right - a.line.left))
    .slice(0, MAX_SAMPLES);
  if (samples.length === 0) {
    return null;
  }
  const strips = samples.map((sample) => {
    const reference = ((sample.line.right - sample.line.left) / start.measure({ text: sample.text, size: 100, tracking: 0 })) * 100;
    return { sample, reference, strip: readStrip({ sample, reference }) };
  });
  const rate = async ({ family, weight }: { family: string; weight: number }) => {
    const face = await loadFace({ family, weight });
    if (face === null || samples.some(({ text }) => !face.canDraw(text))) {
      return { family, weight, mismatch: Infinity, ink: Infinity };
    }
    const all = await Promise.all(strips.map((strip) => getMismatch({ ...strip, face })));
    return { family, weight, mismatch: all.reduce((sum, one) => sum + one.mismatch, 0) / all.length, ink: all.reduce((sum, one) => sum + one.ink, 0) / all.length };
  };
  /*
    Families first, at the two weights every one of them has, then the
    weights in between for the winner.
  */
  const families = [...new Set([named, ...COMMON_FONTS])];
  const rated = await Promise.all(families.flatMap((family) => [400, 700].map((weight) => rate({ family, weight }))));
  const fits = new Map<string, number>();
  rated.forEach(({ family, mismatch }) => fits.set(family, Math.min(mismatch, fits.get(family) ?? Infinity)));
  return {
    item,
    named,
    letters: samples.reduce((sum, { text }) => sum + text.length, 0),
    families: fits,
    rateWeights: (family) => Promise.all(WEIGHTS.map((weight) => rate({ family, weight }))),
  };
}

/*
  Fewer letters than this don't say which font or weight they are.
*/
const MIN_LETTERS = 12;
/*
  A short headline is not enough to set the font of all the small type.
*/
const MIN_LEADER_LETTERS = 16;
/*
  Styles read as one font stay one font when it fits them all about as well.
*/
const MAX_SHARED_LOSS = { large: 1.04, small: 1.17 } as const;
/*
  When not even the best font comes this close, the letters are too small or
  too soft to tell fonts apart.
*/
const MAX_CLEAR_MISMATCH = 0.53;

const MIN_KIND_LETTERS = 60;
const MAX_KIND_FIT = 0.9;
const KIND_VOTES = 4;

/*
  Read as a serif, but every font close to it is a sans, or the other way
  round.
*/
function getIsMisread({ item, named, families, letters }: Rating): boolean {
  const getFit = (family: string) => families.get(family) ?? Infinity;
  const closest = [...families.keys()].sort((a, b) => getFit(a) - getFit(b)).slice(0, KIND_VOTES);
  return !getIsLarge(item) && letters >= MIN_KIND_LETTERS && closest.every((family) => getIsSerif(family) !== getIsSerif(named)) && getFit(closest[0]!) < getFit(named) * MAX_KIND_FIT;
}

function chooseFamily({ rating, leader }: { rating: Rating; leader: string | null }): string {
  const { item, named, families, letters } = rating;
  if (letters < MIN_LETTERS) {
    return leader ?? named;
  }
  const getFit = (family: string) => families.get(family) ?? Infinity;
  const isMisread = getIsMisread(rating);
  /*
    Small letters look alike, so small type stays the serif or sans it was
    read as, unless there is plenty of it and the other kind fits far better.
  */
  const best = [...families.keys()].filter((family) => getIsLarge(item) || getIsSerif(family) === (getIsSerif(named) !== isMisread)).sort((a, b) => getFit(a) - getFit(b))[0]!;
  const family = getFit(best) < getFit(named) * MIN_GAIN[getIsLarge(item) ? "large" : "small"] ? best : named;
  const isUnclear = !getIsLarge(item) && !isMisread && getFit(best) > MAX_CLEAR_MISMATCH;
  return leader !== null && getIsSerif(leader) === getIsSerif(family) && (isUnclear || getFit(leader) <= getFit(family) * MAX_SHARED_LOSS[getIsLarge(item) ? "large" : "small"]) ? leader : family;
}

async function chooseFaces({ styles, loadFace }: { styles: ReadonlyMap<string, Entry[]>; loadFace: LoadFace }): Promise<Map<string, { family: string; weight: number } | null>> {
  const ratings = await Promise.all([...styles].map(async ([style, entries]) => ({ style, rating: await rateFaces({ entries, loadFace }) })));
  const leaders = new Map<string, string>();
  ratings
    .flatMap(({ rating }) => (rating !== null && getIsLarge(rating.item) && rating.letters >= MIN_LEADER_LETTERS ? [rating] : []))
    .sort((a, b) => a.letters - b.letters)
    .forEach((rating) => leaders.set(rating.named, chooseFamily({ rating, leader: null })));
  /*
    Small type that was read as the wrong kind follows the rest of the small
    type.
  */
  const [body] = ratings.flatMap(({ rating }) => (rating !== null && !getIsLarge(rating.item) && !getIsMisread(rating) ? [rating] : [])).sort((a, b) => b.letters - a.letters);
  const bodyFamily = body === undefined ? null : chooseFamily({ rating: body, leader: leaders.get(body.named) ?? null });
  return new Map(
    await Promise.all(
      ratings.map(async ({ style, rating }) => {
        if (rating === null) {
          /*
            Nothing to compare, so it follows the large type.
          */
          const { item } = styles.get(style)![0]!;
          const family = leaders.get(item.webFont ?? DEFAULT_FAMILY);
          return [style, family === undefined ? null : { family, weight: item.isBold ? 700 : 400 }] as const;
        }
        const { item, letters } = rating;
        const weights = await rating.rateWeights(chooseFamily({ rating, leader: getIsMisread(rating) ? bodyFamily : (leaders.get(rating.named) ?? null) }));
        /*
          Scaling a picture blurs its letters but keeps the amount of ink, so
          that is what tells the weight.
        */
        const closest = [...weights].sort((a, b) => Math.abs(Math.log(a.ink)) - Math.abs(Math.log(b.ink)))[0]!;
        /*
          Small letters carry too few pixels to trust a close call, so body
          copy keeps the weight it was read at unless the ink clearly
          disagrees.
        */
        const [regular, bold] = [weights[0]!, weights.at(-1)!];
        const read = item.isBold ? bold : regular;
        const small = item.isBold ? (bold.ink < SMALL_REGULAR_INK ? regular : bold) : regular.ink > SMALL_BOLD_INK ? bold : regular;
        const chosen = letters < MIN_LETTERS ? read : getIsLarge(item) ? closest : small;
        return [style, Number.isFinite(chosen.mismatch) ? { family: chosen.family, weight: chosen.weight } : null] as const;
      }),
    ),
  );
}

function getMedian(values: readonly number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
}

/*
  A measured size this far from the read one comes from a bad measurement.
*/
const MAX_SIZE_CHANGE = 1.8;
/*
  Several lines give a reading that is hard to get this wrong.
*/
const MAX_COPY_CHANGE = 1.4;
const MAX_SIZE_SPREAD = 0.07;
const BOLD = 600;

const SINGLE_LINE_HEIGHT = 1.3;
/*
  How wide a star is in the fonts most readers have.
*/
const SYMBOL_WIDTH = 0.95;

/*
  The room the lines take once they are set, so what is above and below them
  keeps its distance.
*/
function getSetBox({ sample, size, lineHeight, face }: { sample: Sample; size: number; lineHeight: number; face: GraphicFontFace }): PictureItem["box"] {
  const { allLines, frame, pixels } = sample;
  const [left, right] = [Math.min(...allLines.map((line, index) => line.left - face.getLeadingSpace(sample.lines[index]!, size))), Math.max(...allLines.map((line) => line.right))];
  const above = (size * (lineHeight + face.capHeight)) / 2;
  const top = Math.max(0, frame.center.y + allLines[0]!.baseline - above);
  const bottom = Math.min(pixels.height, frame.center.y + allLines.at(-1)!.baseline + size * lineHeight - above);
  return { x: Math.max(0, (frame.center.x + left) / pixels.width), y: top / pixels.height, width: Math.min(1, (right - left) / pixels.width), height: (bottom - top) / pixels.height };
}

/*
  The room between paragraphs is rarely a whole line, so each one keeps its
  own place. Null when a paragraph doesn't start on a line of its own.
*/
function findParagraphs({ item, sample, size, lineHeight, face }: { item: PictureItem; sample: Sample; size: number; lineHeight: number; face: GraphicFontFace }): { words: string; box: PictureItem["box"] }[] | null {
  const texts = item.words.split(/\n\s*\n/).map((text) => text.trim()).filter((text) => text !== "");
  if (texts.length < 2) {
    return null;
  }
  const getCount = (text: string) => cleanWords({ ...item, words: text }).split(" ").length;
  const counts = sample.lines.map(getCount);
  let next = 0;
  const found = texts.map((text) => {
    const from = next;
    let left = getCount(text);
    while (left > 0 && next < counts.length) {
      left -= counts[next]!;
      next += 1;
    }
    const own = { ...sample, lines: sample.lines.slice(from, next), allLines: sample.allLines.slice(from, next) };
    return left === 0 ? { words: text.replace(/\s*\n\s*/g, " "), box: { ...getSetBox({ sample: own, size, lineHeight, face }), x: item.box.x } } : null;
  });
  return found.every((one) => one !== null) ? found : null;
}

const MIN_PARAGRAPH_GAP = 1.3;

/*
  Copy read as one piece still shows its paragraphs in the picture: a wider
  gap after a full stop starts a new one.
*/
function markParagraphs({ item, sample }: { item: PictureItem; sample: Sample }): PictureItem {
  const { lines, allLines } = sample;
  if (lines.length < 4 || /\n\s*\n|\*\*/.test(item.words)) {
    return item;
  }
  const gaps = allLines.slice(1).map((line, index) => line.baseline - allLines[index]!.baseline);
  const usual = getMedian(gaps);
  let words = lines[0]!;
  for (const [index, line] of lines.slice(1).entries()) {
    const isNew = gaps[index]! > usual * MIN_PARAGRAPH_GAP && /[.!?:"”)]$/.test(words);
    words += `${isNew ? "\n\n" : " "}${line}`;
  }
  return { ...item, words };
}

const MIN_ALIGN_SPREAD = 6;

/*
  Which edge the lines share. Null when they are about as long and share
  every edge, or when there is only one.
*/
function findAlign({ allLines, pixels }: Sample): PictureItem["align"] | null {
  if (allLines.length < 2) {
    return null;
  }
  const toEmail = EMAIL_WIDTH_PX / pixels.width;
  const getSpread = (values: readonly number[]) => (Math.max(...values) - Math.min(...values)) * toEmail;
  const spreads = [
    { align: "left" as const, spread: getSpread(allLines.map(({ left }) => left)) },
    { align: "center" as const, spread: getSpread(allLines.map(({ left, right }) => (left + right) / 2)) },
    { align: "right" as const, spread: getSpread(allLines.map(({ right }) => right)) },
  ].sort((a, b) => a.spread - b.spread);
  return spreads[1]!.spread - spreads[0]!.spread > MIN_ALIGN_SPREAD ? spreads[0]!.align : null;
}

const WIDE_GAP = 0.7;
/*
  The room around a dot between two links is smaller than between links on
  their own, and still wider than a space.
*/
const DOT_GAP = 0.4;
const MAX_DOTTED_WIDTH = 0.85;
const SEPARATOR = /[•·|]/;

/*
  Links set in a row have far wider gaps between them than words do. Without
  those gaps the ink says how large the letters are.
*/
function findSegments({ sample, size, face }: { sample: Sample; size: number; face: GraphicFontFace }): { words: string[]; width: number; gap: number } | null {
  const { line, pixels, frame, ground, color } = sample;
  const reach = getColorDistance(ground, color) / 2;
  const top = Math.max(0, Math.round(frame.center.y + line.baseline - size * 0.8));
  const bottom = Math.min(pixels.height, Math.round(frame.center.y + line.baseline + size * 0.1));
  const [from, to] = [Math.max(0, Math.round(frame.center.x + line.left)), Math.min(pixels.width, Math.round(frame.center.x + line.right))];
  const least = size * (SEPARATOR.test(sample.text) ? DOT_GAP : WIDE_GAP);
  const runs: { from: number; to: number }[] = [];
  for (let x = from; x < to; x += 1) {
    const isInk = Array.from({ length: Math.max(0, bottom - top) }, (_, step) => top + step).some((y) => getColorDistance(readPixel({ pixels, x, y }), ground) > reach);
    if (!isInk) continue;
    const last = runs.at(-1);
    if (last !== undefined && x - last.to < least) last.to = x;
    else runs.push({ from: x, to: x });
  }
  const widths = runs.map((run) => run.to - run.from + 1);
  const words = runs.length < 3 ? null : breakToLines({ words: sample.text, widths, measure: (text) => face.measure({ text, size: 100, tracking: 0 }) });
  /*
    A loosely set font has wide spaces between words too. Only gaps at the
    dots count.
  */
  const isDotted = SEPARATOR.test(sample.text);
  const phrases = sample.text.split(/\s+([•·|])\s+/);
  const isAtDots = words !== null && words.length === phrases.length && words.every((text, index) => text === phrases[index]);
  return words === null || (isDotted && !isAtDots) ? null : { words, width: widths.reduce((sum, width) => sum + width, 0), gap: getMedian(runs.slice(1).map((run, index) => run.from - runs[index]!.to)) };
}

const MIN_SPREAD_CAPITALS = 1.1;

interface MeasuredItem {
  isUnderlined: boolean;
  size: number;
  letterSpacing: number;
  lineHeight: number;
  wordsWidth: number;
  box: PictureItem["box"];
  lines: string[];
  wrap: PictureItem["wrap"];
  /*
    Copy with empty lines in it, as one piece for each paragraph.
  */
  paragraphs: { words: string; box: PictureItem["box"] }[] | null;
  align: PictureItem["align"] | null;
  /*
    A row of links, with the room between them as spaces.
  */
  segments: string | null;
}

/*
  The narrowest and the widest column that break the copy at the same words,
  as shares of the type size.
*/
function getWrap({ lines, texts, measure }: { lines: readonly string[]; texts: readonly string[]; measure: (text: string) => number }): PictureItem["wrap"] {
  const least = Math.max(...lines.map(measure));
  const most = Math.min(
    ...lines.slice(1).flatMap((next, index) => {
      const longer = `${lines[index]!} ${next.split(" ")[0]!}`;
      return texts.some((text) => text.includes(longer)) ? [measure(longer)] : [];
    }),
  );
  return Number.isFinite(most) && most > least ? { least, most } : undefined;
}

function measureItem({ entry, face }: { entry: Entry; face: GraphicFontFace }): MeasuredItem | null {
  const { item, pixels } = entry;
  const sample = findSample({ entry, face });
  if (sample === null) {
    return null;
  }
  const toEmail = EMAIL_WIDTH_PX / pixels.width;
  /*
    A font without stars has them set in whatever font the reader has.
  */
  const isSymbols = !face.canDraw(sample.text);
  const measure = (text: string) => (isSymbols ? [...text].length * SYMBOL_WIDTH : face.measure({ text, size: 100, tracking: 0 }) / 100);
  const { lines, allLines } = sample;
  const count = allLines.length;
  const loose = getMedian(lines.map((text, index) => (allLines[index]!.right - allLines[index]!.left) / measure(text)));
  const segments = item.kind === "text" && item.isStrip !== true && count === 1 && (!SEPARATOR.test(item.words) || sample.line.right - sample.line.left < pixels.width * MAX_DOTTED_WIDTH) ? findSegments({ sample, size: loose, face }) : null;
  const [parts, width] = segments === null ? [[sample.text], sample.line.right - sample.line.left] : [segments.words, segments.width];
  const set = parts.reduce((sum, text) => sum + measure(text), 0);
  const full = count > 1 ? loose : width / set;
  /*
    Capitals set wide: their height gives the size, and what is left of the
    width goes between the letters.
  */
  const isCapitals = count === 1 && /[A-Z]{3}/.test(sample.text) && sample.text === sample.text.toUpperCase();
  const byHeight = sample.line.height / face.capHeight;
  const isSpread = isCapitals && full > byHeight * MIN_SPREAD_CAPITALS;
  const size = (isSpread ? byHeight : full) * toEmail;
  const read = item.size ?? size;
  const limit = count > 2 ? MAX_COPY_CHANGE : MAX_SIZE_CHANGE;
  if (size > read * limit || size < read / limit) {
    return null;
  }
  const gaps = parts.reduce((sum, text) => sum + text.length - 1, 0);
  const letterSpacing = isSpread ? Math.floor(((width * toEmail - set * size) / Math.max(1, gaps)) * 10) / 10 : 0;
  const pitch = count < 2 ? SINGLE_LINE_HEIGHT : (getMedian(allLines.slice(1).map((line, index) => line.baseline - allLines[index]!.baseline)) * toEmail) / size;
  const lineHeight = Math.round(Math.min(2, Math.max(0.9, pitch)) * 100) / 100;
  const paragraphs = item.kind === "text" ? findParagraphs({ item: markParagraphs({ item, sample }), sample, size: size / toEmail, lineHeight, face }) : null;
  return {
    size,
    wrap: letterSpacing > 0 ? undefined : getWrap({ lines, texts: paragraphs?.map(({ words }) => words) ?? [cleanWords(item)], measure }),
    isUnderlined: sample.isUnderlined,
    align: findAlign(sample),
    letterSpacing,
    segments: segments === null ? null : segments.words.join(" ".repeat(Math.min(12, Math.max(2, Math.round((segments.gap * toEmail) / (measure(" ") * size + letterSpacing)))))),
    box: getSetBox({ sample, size: size / toEmail, lineHeight, face }),
    paragraphs,
    wordsWidth: Math.max(...lines.map((text) => measure(text) * size + letterSpacing * text.length)),
    lines,
    lineHeight,
  };
}

/*
  A few letters are hard to measure, so words take the size of the longest
  ones about as large.
*/
function settleSize({ own, all }: { own: number; all: readonly { size: number; length: number }[] }): number {
  return all.filter(({ size }) => Math.abs(size - own) <= own * MAX_SIZE_SPREAD).sort((a, b) => b.length - a.length)[0]?.size ?? own;
}

/*
  Words too short to measure sit level with the measured words beside them.
*/
function alignWithRow({ item, items }: { item: PictureItem; items: readonly PictureItem[] }): PictureItem {
  if ((item.kind !== "text" && item.kind !== "heading") || item.isMeasured === true || item.panel !== undefined) {
    return item;
  }
  const middle = item.box.y + item.box.height / 2;
  const beside = items.find((other) => other.kind === item.kind && other.isMeasured === true && other.webFont === item.webFont && other.isBold === item.isBold && (other.wordsWidth ?? 0) > 0 && middle > other.box.y && middle < other.box.y + other.box.height && Math.abs((other.size ?? 0) - (item.size ?? 0)) <= 2);
  return beside === undefined ? item : { ...item, size: beside.size, lineHeight: beside.lineHeight, box: { ...item.box, y: beside.box.y, height: beside.box.height } };
}

const getIsLink = (item: PictureItem) => item.kind === "button" && item.fill === null && item.panel === undefined;

/*
  Links set in one row look the same, so short ones take after the longest.
*/
function evenOutLinks({ item, items }: { item: PictureItem; items: readonly PictureItem[] }): PictureItem {
  if (!getIsLink(item)) {
    return item;
  }
  const middle = item.box.y + item.box.height / 2;
  const [first] = items.filter((other) => getIsLink(other) && other.webFont === item.webFont && middle > other.box.y && middle < other.box.y + other.box.height).sort((a, b) => b.words.length - a.words.length);
  return first === undefined ? item : { ...item, size: first.size, color: first.color, isUnderlined: first.isUnderlined };
}

function getSurroundings({ item, items, pixels, background }: { item: PictureItem; items: readonly PictureItem[]; pixels: BandPixels; background: string | null }): Pick<Entry, "behind" | "rivals" | "floor"> {
  const beside = items.filter((other) => other !== item && other.box.x < item.box.x + item.box.width && other.box.x + other.box.width > item.box.x);
  return {
    behind: item.fill === null ? background : null,
    rivals: beside.filter((other) => isType(other) && other.panel === undefined).map(({ box }) => ({ top: box.y * pixels.height, bottom: (box.y + box.height) * pixels.height })),
    floor: Math.min(1, ...beside.filter((other) => other.box.y >= item.box.y + item.box.height).map((other) => other.box.y)),
  };
}

export async function matchType({ bands, loadFace }: { bands: readonly { reading: BandReading; pixels: BandPixels }[]; loadFace: LoadFace }): Promise<BandReading[]> {
  const entries = bands.flatMap(({ reading, pixels }) =>
    reading.items.flatMap((item): Entry[] => (item.panel !== undefined ? item.panel.items.map((one) => ({ item: { ...one, kind: one.kind === "art" ? "label" : one.kind }, pixels })) : [{ item, pixels, ...getSurroundings({ item, items: reading.items, pixels, background: reading.background }) }])).filter(({ item }) => isType(item)),
  );
  const styles = new Map<string, Entry[]>();
  entries.forEach((entry) => styles.set(getStyle(entry.item), [...(styles.get(getStyle(entry.item)) ?? []), entry]));
  const chosen = await chooseFaces({ styles, loadFace });
  const measured = new Map<string, { sizes: { size: number; read: number; length: number }[]; found: Map<string, MeasuredItem> }>();
  const getSizeKey = getStyle;
  const getItemKey = (item: PictureItem) => `${JSON.stringify(item.box)}|${item.words}`;
  for (const entry of entries) {
    const face = chosen.get(getStyle(entry.item));
    /*
      Email loads the regular and the bold cut only.
    */
    const loaded = face == null ? null : await loadFace({ family: face.family, weight: face.weight >= BOLD ? 700 : 400 });
    const found = loaded === null ? null : measureItem({ entry, face: loaded });
    if (found === null) continue;
    const known = measured.get(getSizeKey(entry.item)) ?? { sizes: [], found: new Map<string, MeasuredItem>() };
    known.sizes.push({ size: found.size, read: entry.item.size ?? found.size, length: entry.item.words.length });
    known.found.set(getItemKey(entry.item), found);
    measured.set(getSizeKey(entry.item), known);
  }
  const update = (item: PictureItem): PictureItem => {
    if (item.panel !== undefined) {
      return { ...item, panel: { ...item.panel, items: item.panel.items.map((one) => updateType({ ...one, kind: one.kind === "art" ? "label" : one.kind })) } };
    }
    return isType(item) ? updateType(item) : item;
  };
  const updateType = (item: PictureItem): PictureItem => {
    const face = chosen.get(getStyle(item));
    if (face == null) {
      return item;
    }
    const known = measured.get(getSizeKey(item));
    const own = known?.found.get(getItemKey(item));
    return {
      ...item,
      webFont: face.family,
      weight: face.weight,
      isBold: face.weight >= BOLD,
      ...(known === undefined || own === undefined
        ? { ...(known === undefined || item.size === null ? {} : { size: Math.round(item.size * getMedian(known.sizes.map(({ size, read }) => size / read))) }) }
        : {
            size: Math.round(item.kind === "heading" || item.isStrip === true || own.letterSpacing > 0 ? own.size : settleSize({ own: own.size, all: known.sizes })),
            isMeasured: true,
            isUnderlined: own.isUnderlined,
            wordsWidth: own.wordsWidth,
            ...(own.wrap === undefined ? {} : { wrap: own.wrap }),
            ...(own.letterSpacing > 0 ? { letterSpacing: own.letterSpacing } : {}),
            lineHeight: own.lineHeight,
          }),
      ...(own !== undefined && (item.kind === "text" || item.kind === "heading" || ((item.kind === "button" || item.kind === "label") && item.fill === null && item.outline === undefined)) && item.tilt === undefined && item.isStrip !== true ? { box: own.box } : {}),
      ...(own?.align == null || item.tilt !== undefined || (item.kind !== "text" && item.kind !== "heading") ? {} : { align: own.align }),
      ...(own?.segments == null ? {} : { words: own.segments }),
      ...(item.kind === "heading" && own !== undefined && !item.words.includes("**") ? { words: own.lines.join("\n") } : {}),
    };
  };
  const split = (item: PictureItem): PictureItem[] => {
    const own = item.kind === "text" && item.panel === undefined ? measured.get(getSizeKey(item))?.found.get(getItemKey(item)) : undefined;
    const whole = update(item);
    return own?.paragraphs == null ? [whole] : own.paragraphs.map(({ words, box }) => ({ ...whole, words, box: { ...box, width: whole.box.x + whole.box.width - box.x } }));
  };
  return bands.map(({ reading }) => {
    const items = reading.items.flatMap(split);
    return { ...reading, items: items.map((item) => evenOutLinks({ item: alignWithRow({ item, items }), items })) };
  });
}
