import { EMAIL_WIDTH_PX } from "./email-width";
import { getColorDistance, getCommonColor, readPixel, toHexColor, type Rgb } from "./ink";
import type { BandReading, PictureBox, PictureItem } from "./reading";
import { settleBoxes, splitHeading } from "./settle-boxes";

/*
  Repairs a reading before anything is cut: words that are already part of a
  photo are not set again as text, overlapping cut-outs become one picture,
  tilted signs stay pictures and pictures nobody listed are found from the
  pixels. Everything here is measured, nothing is guessed about the words.
*/

export interface BandPixels {
  data: Buffer;
  width: number;
  height: number;
  channels: number;
}

/*
  A tilted panel has its own box and its own words, so nothing here joins it.
*/
const isPicture = (item: PictureItem) => (item.kind === "photo" || item.kind === "art") && item.panel === undefined;

function getOverlap(a: PictureBox, b: PictureBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

function joinBoxes(a: PictureBox, b: PictureBox): PictureBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

const joinText = (parts: readonly string[], separator = " ") => parts.filter((part) => part !== "").join(separator);

/*
  More than half inside a photo means it is painted on the photo.
*/
const INSIDE_SHARE = 0.5;

function absorbWordsOnPhotos(items: readonly PictureItem[]): PictureItem[] {
  const taken = new Set<PictureItem>();
  const photos = items.map((item) => {
    if (item.kind !== "photo") {
      return item;
    }
    const inside = items.filter((other) => !isPicture(other) && other.panel === undefined && !taken.has(other) && getOverlap(item.box, other.box) > other.box.width * other.box.height * INSIDE_SHARE);
    inside.forEach((other) => taken.add(other));
    const [first] = [...inside].sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
    return first === undefined
      ? item
      : {
          ...item,
          words: joinText([item.words, ...inside.map((other) => other.words)], "\n"),
          keptBecause: "on-photo" as const,
          color: item.color ?? first.color,
          size: item.size ?? first.size,
          isBold: item.isBold || first.isBold,
          webFont: item.webFont ?? first.webFont,
        };
  });
  return photos.filter((item) => !taken.has(item));
}

/*
  Boxes are loose, so a sliver of shared edge is not an overlap.
*/
const SLIVER_SHARE = 0.02;

function joinPictures(a: PictureItem, b: PictureItem): PictureItem {
  return {
    ...a,
    kind: a.kind === "photo" || b.kind === "photo" ? "photo" : "art",
    box: joinBoxes(a.box, b.box),
    words: joinText([a.words, b.words]),
    keptBecause: a.keptBecause ?? b.keptBecause,
    radius: 0,
    isMissed: a.isMissed === true && b.isMissed === true,
    align: "center",
    description: joinText([a.description, b.description], ", "),
  };
}

function joinOverlappingPictures(items: readonly PictureItem[]): PictureItem[] {
  const others = items.filter((item) => !isPicture(item));
  const clusters = items.filter(isPicture).map((item) => ({ item, count: 1 }));
  const joinWhere = (shouldJoin: (a: { item: PictureItem; count: number }, b: { item: PictureItem; count: number }) => boolean) => {
    for (let index = 0; index < clusters.length; index += 1) {
      const next = clusters.findIndex((other, at) => at > index && shouldJoin(clusters[index]!, other));
      if (next !== -1) {
        const [other] = clusters.splice(next, 1);
        clusters[index] = { item: joinPictures(clusters[index]!.item, other!.item), count: clusters[index]!.count + other!.count };
        index = -1;
      }
    }
  };
  joinWhere((a, b) => getOverlap(a.item.box, b.item.box) > Math.min(a.item.box.width * a.item.box.height, b.item.box.width * b.item.box.height) * SLIVER_SHARE);
  /*
    A picture standing beside a group of overlapping ones belongs to the
    same scene.
  */
  joinWhere((a, b) => {
    const shared = Math.min(a.item.box.y + a.item.box.height, b.item.box.y + b.item.box.height) - Math.max(a.item.box.y, b.item.box.y);
    const joined = joinBoxes(a.item.box, b.item.box);
    return a.count + b.count > 2 && shared > Math.min(a.item.box.height, b.item.box.height) / 2 && others.every((other) => getOverlap(joined, other.box) === 0);
  });
  /*
    A scene keeps the full width, so the ground it stands on isn't cut off.
  */
  const scenes = clusters.map(({ item, count }) => {
    const wide = { ...item.box, x: 0, width: 1 };
    return count > 2 && others.every((other) => getOverlap(wide, other.box) === 0) ? { ...item, box: wide } : item;
  });
  return [...others, ...scenes].sort((a, b) => a.box.y - b.box.y);
}

const toChannels = (hex: string) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));

function createMatcher({ pixels, hex, tolerance }: { pixels: BandPixels; hex: string; tolerance: number }): (x: number, y: number) => boolean {
  const color = toChannels(hex);
  return (x, y) => {
    const offset = (y * pixels.width + x) * pixels.channels;
    return color.every((value, channel) => Math.abs(pixels.data[offset + channel]! - value) <= tolerance);
  };
}

const MIN_TILT_DEGREES = 2;
const MIN_SIGN_WIDTH = 0.3;
const FILL_NOISE = 40;

/*
  A filled shape whose top edge climbs is a tilted sign, even when it was
  read as a level label.
*/
function getIsTilted({ item, pixels }: { item: PictureItem; pixels: BandPixels }): boolean {
  if (item.fill === null || item.box.width < MIN_SIGN_WIDTH) {
    return false;
  }
  const isFill = createMatcher({ pixels, hex: item.fill, tolerance: FILL_NOISE });
  const slack = item.box.height * 0.25;
  const from = Math.max(0, Math.round((item.box.y - slack) * pixels.height));
  const to = Math.min(pixels.height - 1, Math.round((item.box.y + item.box.height / 2) * pixels.height));
  const findTop = (share: number) => {
    const x = Math.min(pixels.width - 1, Math.round((item.box.x + item.box.width * share) * pixels.width));
    for (let y = from; y <= to; y += 1) {
      if (isFill(x, y) && isFill(x, Math.min(pixels.height - 1, y + 3))) return y;
    }
    return null;
  };
  const tops = [0.2, 0.5, 0.8].map(findTop);
  if (tops.some((top) => top === null)) {
    return false;
  }
  const [left, middle, right] = tops as [number, number, number];
  const run = item.box.width * 0.6 * pixels.width;
  const isStraight = Math.abs(middle - (left + right) / 2) <= Math.max(2, Math.abs(right - left) * 0.25);
  return isStraight && (Math.atan2(Math.abs(right - left), run) * 180) / Math.PI >= MIN_TILT_DEGREES;
}

/*
  Channel distance that still counts as the band's own background.
*/
const BACKGROUND_NOISE = 22;
/*
  A gap has to be this tall, as a share of the email's width, to hold a
  picture nobody listed.
*/
const MIN_MISSED_HEIGHT = 0.12;

function findMissedPictures({ items, pixels, background }: { items: readonly PictureItem[]; pixels: BandPixels; background: string }): PictureItem[] {
  const { width, height } = pixels;
  const isPlain = createMatcher({ pixels, hex: background, tolerance: BACKGROUND_NOISE });
  const minHeight = MIN_MISSED_HEIGHT * width;
  const gaps: { top: number; bottom: number }[] = [];
  let cursor = 0;
  for (const { box } of [...items].sort((a, b) => a.box.y - b.box.y)) {
    gaps.push({ top: cursor, bottom: Math.floor(box.y * height) });
    cursor = Math.max(cursor, Math.ceil((box.y + box.height) * height));
  }
  gaps.push({ top: cursor, bottom: height });
  return gaps.flatMap(({ top, bottom }): PictureItem[] => {
    /*
      Lines of words have plain rows between them and a picture has none, so
      only an unbroken run counts.
    */
    const runs: { from: number; to: number; left: number; right: number }[] = [];
    for (let y = top; y < bottom; y += 1) {
      const busy = Array.from({ length: Math.ceil(width / 3) }, (_, step) => step * 3).filter((x) => !isPlain(x, y));
      if (busy.length <= 2) continue;
      const row = { from: y, to: y + 1, left: busy[0]!, right: Math.min(width, busy.at(-1)! + 3) };
      const run = runs.at(-1);
      if (run?.to === y) {
        Object.assign(run, { to: row.to, left: Math.min(run.left, row.left), right: Math.max(run.right, row.right) });
      } else {
        runs.push(row);
      }
    }
    return runs.filter((run) => run.to - run.from >= minHeight && run.right - run.left >= minHeight).map((run) => makeMissedPicture({ run, pixels })).map((item) => ({ ...item, isMissed: true }));
  });
}

function makeMissedPicture({ run, pixels }: { run: { from: number; to: number; left: number; right: number }; pixels: BandPixels }): PictureItem {
  return {
    kind: "photo",
    box: { x: run.left / pixels.width, y: run.from / pixels.height, width: (run.right - run.left) / pixels.width, height: (run.to - run.from) / pixels.height },
    column: 0, words: "", keptBecause: null, color: null, fill: null, size: null, isBold: false, align: "center", radius: 0, font: "sans", webFont: null, description: "",
  };
}

/*
  Whether the section above or below has the same color, so the ground runs
  on past the end of the band.
*/
export interface OpenEnds {
  top: boolean;
  bottom: boolean;
}

const RULE_NOISE = 8;
const MIN_RULE_WIDTH = 0.6;
const MAX_RULE_HEIGHT = 0.006;
const RULE_CLEARANCE = 0.012;

/*
  Thin lines across the email in the gaps between things. Flat background has
  to sit above and below, so grain in a photo or the edge of a section is not
  taken for a line.
*/
function findRules({ items, pixels, background, isOpen }: { items: readonly PictureItem[]; pixels: BandPixels; background: string; isOpen: OpenEnds }): PictureItem[] {
  const { width, height, data, channels } = pixels;
  const isPlain = createMatcher({ pixels, hex: background, tolerance: RULE_NOISE });
  const step = 4;
  const isLine = (y: number) => {
    const xs = Array.from({ length: Math.floor(width / step) }, (_, index) => index * step).filter((x) => !isPlain(x, y));
    const [first, last] = [xs[0] ?? 0, xs.at(-1) ?? 0];
    return last - first >= MIN_RULE_WIDTH * width && xs.length >= ((last - first) / step) * 0.98 ? { left: first, right: Math.min(width, last + step) } : null;
  };
  const clearance = Math.max(4, Math.round(RULE_CLEARANCE * width));
  const isRowPlain = (y: number) => y < 0 ? isOpen.top : y >= height ? isOpen.bottom : Array.from({ length: Math.floor(width / step) }, (_, index) => index * step).every((x) => isPlain(x, y));
  const getIsClear = ({ from, direction }: { from: number; direction: 1 | -1 }) =>
    Array.from({ length: clearance }, (_, index) => from + direction * (index + 2)).every(isRowPlain);
  const rules: PictureItem[] = [];
  for (let y = isOpen.top ? 0 : 1; y < (isOpen.bottom ? height : height - 1); y += 1) {
    const line = isLine(y);
    if (line === null) continue;
    let end = y + 1;
    while (end < height && isLine(end) !== null) end += 1;
    const box = { x: line.left / width, y: y / height, width: (line.right - line.left) / width, height: (end - y) / height };
    const isThin = end - y <= Math.max(2, MAX_RULE_HEIGHT * width) && getIsClear({ from: y, direction: -1 }) && getIsClear({ from: end - 1, direction: 1 });
    if (isThin && items.every((item) => getOverlap(item.box, box) === 0)) {
      const offset = (y * width + Math.round((line.left + line.right) / 2)) * channels;
      const color = `#${[0, 1, 2].map((channel) => data[offset + channel]!.toString(16).padStart(2, "0")).join("")}`;
      rules.push({ ...makeMissedPicture({ run: { from: y, to: end, left: line.left, right: line.right }, pixels }), kind: "rule", color });
    }
    y = end;
  }
  return rules;
}

const RING = 0.008;

/*
  How much of the thin frame just outside a box is the band's background.
*/
function getPlainAround({ box, pixels, background, tolerance = BACKGROUND_NOISE }: { box: PictureBox; pixels: BandPixels; background: string; tolerance?: number }): number {
  const isPlain = createMatcher({ pixels, hex: background, tolerance });
  const gap = Math.round(RING * pixels.width);
  const [left, right] = [Math.round(box.x * pixels.width) - gap, Math.round((box.x + box.width) * pixels.width) + gap];
  const [top, bottom] = [Math.round(box.y * pixels.height) - gap, Math.round((box.y + box.height) * pixels.height) + gap];
  let [plain, all] = [0, 0];
  const count = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= pixels.width || y >= pixels.height) return;
    all += 1;
    plain += isPlain(x, y) ? 1 : 0;
  };
  for (let x = left; x <= right; x += 2) [top, bottom].forEach((y) => count(x, y));
  for (let y = top; y <= bottom; y += 2) [left, right].forEach((x) => count(x, y));
  return all === 0 ? 1 : plain / all;
}

const MAX_SCRAP_SHARE = 0.06;

/*
  A wordless bit of art lying on something else, such as tape on a note, is
  only a scrap once it is cut out.
*/
function getIsScrap({ item, pixels, background }: { item: PictureItem; pixels: BandPixels; background: string }): boolean {
  const area = (item.box.width * pixels.width * item.box.height * pixels.height) / pixels.width ** 2;
  return item.kind === "art" && item.words === "" && area < MAX_SCRAP_SHARE && getPlainAround({ box: item.box, pixels, background }) < 0.75;
}

const FULL_WIDTH = 0.97;
const NEARLY_FULL_WIDTH = 0.93;

/*
  A picture this wide runs from side to side. Cut a little narrower it would
  be stretched and no longer meet the picture under it.
*/
function snapToSides(item: PictureItem): PictureItem {
  return isPicture(item) && item.box.width >= NEARLY_FULL_WIDTH ? { ...item, box: { ...item.box, x: 0, width: 1 } } : item;
}


/*
  A photo as wide as the email often runs on behind the words above or below
  it. The box then grows over them, and they count as words on the photo.
*/
function growOverWords({ items, pixels, background }: { items: readonly PictureItem[]; pixels: BandPixels; background: string }): PictureItem[] {
  return items.map((item) => {
    if (item.kind !== "photo" || item.box.width < FULL_WIDTH) {
      return item;
    }
    const behind = items.filter((other) => !isPicture(other) && other.panel === undefined && other.fill === null && getOverlap(item.box, other.box) === 0 && getPlainAround({ box: other.box, pixels, background }) < 0.2);
    return behind.reduce((grown, other) => {
      const box = joinBoxes(grown.box, other.box);
      const isClear = items.every((one) => one === item || behind.includes(one) || getOverlap(box, one.box) === 0);
      return isClear ? { ...grown, box } : grown;
    }, item);
  });
}

const MAX_LEFT_DRIFT = 0.01;

/*
  A paragraph read as two pieces: the first stops mid-sentence and the second
  goes on in lowercase right under it.
*/
function joinSplitCopy(items: readonly PictureItem[]): PictureItem[] {
  return items.reduce<PictureItem[]>((done, item) => {
    const last = done.at(-1);
    const isOne =
      last !== undefined &&
      last.kind === "text" &&
      item.kind === "text" &&
      last.panel === undefined &&
      item.panel === undefined &&
      last.size === item.size &&
      last.color === item.color &&
      Math.abs(last.box.x - item.box.x) < MAX_LEFT_DRIFT &&
      item.box.y >= last.box.y &&
      /[\p{Ll},]$/u.test(last.words) &&
      /^\p{Ll}/u.test(item.words);
    return isOne ? [...done.slice(0, -1), { ...last, box: joinBoxes(last.box, item.box), words: `${last.words}${/\n/.test(last.words) ? "\n" : " "}${item.words}` }] : [...done, item];
  }, []);
}

const CLOSED: OpenEnds = { top: false, bottom: false };

export function tidyReading({ reading, pixels, background, isOpen = CLOSED }: { reading: BandReading; pixels: BandPixels; background: string | null; isOpen?: OpenEnds }): BandReading {
  const settled = settleBoxes({ items: reading.items, pixels });
  const copy = joinSplitCopy(settled.flatMap((item) => splitHeading({ item, items: settled, pixels }))).map((item) => growOverLetters({ item, pixels, background }));
  const signs = copy.map((item) => growOverCopy({ item, items: copy, pixels })).map((item): PictureItem =>
    (item.kind === "label" || item.kind === "heading") && getIsTilted({ item, pixels }) ? { ...item, kind: "art", keptBecause: "tilted" } : item,
  );
  if (background === null) {
    return { ...reading, items: joinOverlappingPictures(absorbWordsOnPhotos(signs)) };
  }
  const ready = findStrips({ items: signs, pixels, background });
  const whole = ready.filter((item) => !getIsScrap({ item, pixels, background }));
  const joined = joinOverlappingPictures(absorbWordsOnPhotos(growOverWords({ items: whole, pixels, background })));
  const missed = findMissedPictures({ items: joined, pixels, background });
  const found = [...joined, ...missed].sort((a, b) => a.box.y - b.box.y);
  const items = joinStacked(found.map((item) => spreadPhoto({ item, items: found, pixels, background })));
  const wide = items.map(snapToSides);
  const grown = wide.map((item) => growToBandEdges({ item, items: wide, pixels, background }));
  return { ...reading, items: [...grown, ...findRules({ items: grown, pixels, background, isOpen })].sort((a, b) => a.box.y - b.box.y) };
}

const STRIP_NOISE = 14;
const MAX_STRIP_HEIGHT = 0.16;
/*
  Letters cover the rest of a row.
*/
const MIN_STRIP_SHARE = 0.25;
const MIN_STRIP_DISTANCE = 40;

/*
  Words on a band of their own color that runs from edge to edge. The words
  may run off the edge too, so it is the most common color there that counts.
*/
function findStrips({ items, pixels, background }: { items: readonly PictureItem[]; pixels: BandPixels; background: string }): PictureItem[] {
  const { width, height } = pixels;
  const columns = Array.from({ length: 100 }, (_, step) => Math.floor(((step + 0.5) / 100) * width));
  return items.map((item) => {
    if ((item.kind !== "text" && item.kind !== "heading") || (item.fill !== null && item.box.width < NEARLY_FULL_WIDTH)) {
      return item;
    }
    const [from, to] = [Math.round(item.box.y * height), Math.min(height, Math.round((item.box.y + item.box.height) * height))];
    const rows = Array.from({ length: Math.max(0, to - from) }, (_, step) => from + step);
    const findEdge = (xs: readonly number[]) => getCommonColor({ colors: rows.flatMap((y) => xs.map((x) => readPixel({ pixels, x, y }))) });
    const [left, right] = [findEdge([1, 3, 5]), findEdge([width - 6, width - 4, width - 2])];
    if (left === null || right === null || getColorDistance(left, right) > STRIP_NOISE || getColorDistance(left, toChannels(background) as Rgb) < MIN_STRIP_DISTANCE) {
      return item;
    }
    const isStrip = (y: number) => columns.filter((x) => getColorDistance(readPixel({ pixels, x, y }), left) <= STRIP_NOISE * 3).length > columns.length * MIN_STRIP_SHARE;
    let [top, bottom] = [Math.round((from + to) / 2), Math.round((from + to) / 2)];
    while (top > 0 && isStrip(top - 1)) top -= 1;
    while (bottom < height - 1 && isStrip(bottom + 1)) bottom += 1;
    const box = { x: 0, y: top / height, width: 1, height: (bottom - top + 1) / height };
    const isAlone = items.every((other) => other === item || getOverlap(other.box, box) === 0);
    return isAlone && top <= from && bottom >= to - 1 && box.height * height < MAX_STRIP_HEIGHT * width ? { ...item, isStrip: true, fill: toHexColor(left), align: "center" as const, box } : item;
  });
}

const MAX_FLAT_AROUND = 0.5;
const MIN_DRAWN_SIDE = 0.12;

/*
  Something drawn on the ground, such as the floor people stand on, runs on
  past both sides of the box.
*/
function getIsCutBySides({ box, pixels, background }: { box: PictureBox; pixels: BandPixels; background: string }): boolean {
  const isPlain = createMatcher({ pixels, hex: background, tolerance: RULE_NOISE });
  const gap = Math.round(RING * pixels.width);
  const [from, to] = [Math.round(box.y * pixels.height), Math.min(pixels.height, Math.round((box.y + box.height) * pixels.height))];
  return [Math.round(box.x * pixels.width) - gap, Math.round((box.x + box.width) * pixels.width) + gap].every((x) => {
    if (x < 0 || x >= pixels.width) return false;
    const drawn = Array.from({ length: Math.max(0, to - from) }, (_, step) => from + step).filter((y) => !isPlain(x, y));
    return drawn.length > (to - from) * MIN_DRAWN_SIDE;
  });
}

/*
  A photo whose surroundings are not plain either fades into its band, so a
  tight cut would show its edges. It takes the full width and all the room
  down to what comes next.
*/
function spreadPhoto({ item, items, pixels, background }: { item: PictureItem; items: readonly PictureItem[]; pixels: BandPixels; background: string }): PictureItem {
  if (item.kind !== "photo" || item.box.width >= FULL_WIDTH || item.box.width < 0.45 || (getPlainAround({ box: item.box, pixels, background, tolerance: RULE_NOISE }) > MAX_FLAT_AROUND && !getIsCutBySides({ box: item.box, pixels, background }))) {
    return item;
  }
  const others = items.filter((other) => other !== item).map((other) => other.box);
  const top = Math.max(0, ...others.filter((box) => box.y + box.height <= item.box.y + 0.02).map((box) => box.y + box.height));
  const bottom = Math.min(1, ...others.filter((box) => box.y >= item.box.y + item.box.height - 0.02).map((box) => box.y));
  const box = { x: 0, y: Math.min(top, item.box.y), width: 1, height: Math.max(bottom, item.box.y + item.box.height) - Math.min(top, item.box.y) };
  return others.every((other) => getOverlap(box, other) === 0) ? { ...item, box, radius: 0 } : item;
}

const MIN_DRAWN_COLUMNS = 2;

/*
  A full-width photo that nearly reaches the start or end of its band runs to
  it when something is still drawn there, so a curve or a torn edge stays in
  the picture.
*/
function growToBandEdges({ item, items, pixels, background }: { item: PictureItem; items: readonly PictureItem[]; pixels: BandPixels; background: string }): PictureItem {
  if (item.kind !== "photo" || item.box.width < FULL_WIDTH) {
    return item;
  }
  const isPlain = createMatcher({ pixels, hex: background, tolerance: BACKGROUND_NOISE });
  const columns = Array.from({ length: 50 }, (_, step) => Math.floor((step / 50) * pixels.width));
  const getIsPart = ({ from, to }: { from: number; to: number }) => {
    const room = { x: 0, y: from, width: 1, height: to - from };
    const [first, last] = [Math.round(from * pixels.height), Math.round(to * pixels.height)];
    if (last <= first || last - first >= MIN_MISSED_HEIGHT * pixels.width || items.some((other) => other !== item && getOverlap(room, other.box) > 0)) {
      return false;
    }
    return Array.from({ length: last - first }, (_, step) => first + step).some((y) => columns.filter((x) => !isPlain(x, y)).length > MIN_DRAWN_COLUMNS);
  };
  const end = item.box.y + item.box.height;
  const top = getIsPart({ from: 0, to: item.box.y }) ? 0 : item.box.y;
  const bottom = getIsPart({ from: end, to: 1 }) ? 1 : end;
  return { ...item, box: { ...item.box, y: top, height: bottom - top } };
}

/*
  The room words take at the least, in lines of their own size.
*/
const TIGHT_LINE_HEIGHT = 1.2;
const TIGHT_GAP = 0.4;

/*
  Long copy is at times boxed around its first lines only. The box then grows
  toward what comes next, so the rest of the lines are found.
*/
function growOverCopy({ item, items, pixels }: { item: PictureItem; items: readonly PictureItem[]; pixels: BandPixels }): PictureItem {
  const lines = item.words.split("\n");
  if (item.kind !== "text" || item.size === null || lines.length < 3) {
    return item;
  }
  const line = (item.size * pixels.width) / EMAIL_WIDTH_PX / pixels.height;
  const needed = lines.reduce((sum, words) => sum + line * (words.trim() === "" ? TIGHT_GAP : TIGHT_LINE_HEIGHT), 0);
  if (item.box.height >= needed) {
    return item;
  }
  const end = item.box.y + item.box.height;
  const next = Math.min(1, ...items.filter((other) => other !== item && other.box.y >= end - 0.01 && other.box.x < item.box.x + item.box.width && other.box.x + other.box.width > item.box.x).map((other) => other.box.y));
  return { ...item, box: { ...item.box, height: Math.max(item.box.height, next - line / 2 - item.box.y) } };
}

const LETTER_NOISE = 75;
const MAX_LETTER_GROWTH = 0.9;

/*
  A headline's box at times ends halfway through its last line, and what is
  below it would then keep the bottom half of the letters.
*/
function growOverLetters({ item, pixels, background }: { item: PictureItem; pixels: BandPixels; background: string | null }): PictureItem {
  if (item.kind !== "heading" || item.fill !== null || item.color === null || item.size === null || item.panel !== undefined) {
    return item;
  }
  const color = toChannels(item.color) as Rgb;
  if (background !== null && getColorDistance(color, toChannels(background) as Rgb) < LETTER_NOISE * 1.5) {
    return item;
  }
  const [left, right] = [Math.round(item.box.x * pixels.width), Math.min(pixels.width, Math.round((item.box.x + item.box.width) * pixels.width))];
  const hasLetters = (y: number) => {
    for (let x = left; x < right; x += 1) {
      if (getColorDistance(readPixel({ pixels, x, y }), color) < LETTER_NOISE) return true;
    }
    return false;
  };
  const end = Math.round((item.box.y + item.box.height) * pixels.height);
  const limit = Math.min(pixels.height, end + Math.round((item.size * pixels.width * MAX_LETTER_GROWTH) / EMAIL_WIDTH_PX));
  let bottom = end;
  while (bottom < limit && hasLetters(bottom)) bottom += 1;
  return bottom === end || bottom === limit ? item : { ...item, box: { ...item.box, height: (bottom + 1) / pixels.height - item.box.y } };
}

/*
  Full-width pictures that touch are one picture.
*/
function joinStacked(items: readonly PictureItem[]): PictureItem[] {
  return items.reduce<PictureItem[]>((done, item) => {
    const last = done.at(-1);
    const isOne =
      last !== undefined && isPicture(last) && isPicture(item) && last.box.width >= FULL_WIDTH && item.box.width >= FULL_WIDTH && item.box.y - (last.box.y + last.box.height) < 0.01;
    return isOne ? [...done.slice(0, -1), joinPictures(last, item)] : [...done, item];
  }, []);
}
