import type { BandReading, PictureBox, PictureItem } from "./reading";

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

const isPicture = (item: PictureItem) => item.kind === "photo" || item.kind === "art";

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
    const inside = items.filter((other) => !isPicture(other) && !taken.has(other) && getOverlap(item.box, other.box) > other.box.width * other.box.height * INSIDE_SHARE);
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
    return runs.filter((run) => run.to - run.from >= minHeight && run.right - run.left >= minHeight).map((run) => makeMissedPicture({ run, pixels }));
  });
}

function makeMissedPicture({ run, pixels }: { run: { from: number; to: number; left: number; right: number }; pixels: BandPixels }): PictureItem {
  return {
    kind: "photo",
    box: { x: run.left / pixels.width, y: run.from / pixels.height, width: (run.right - run.left) / pixels.width, height: (run.to - run.from) / pixels.height },
    column: 0, words: "", keptBecause: null, color: null, fill: null, size: null, isBold: false, align: "center", radius: 0, font: "sans", webFont: null, description: "",
  };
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
function findRules({ items, pixels, background }: { items: readonly PictureItem[]; pixels: BandPixels; background: string }): PictureItem[] {
  const { width, height, data, channels } = pixels;
  const isPlain = createMatcher({ pixels, hex: background, tolerance: RULE_NOISE });
  const step = 4;
  const isLine = (y: number) => {
    const xs = Array.from({ length: Math.floor(width / step) }, (_, index) => index * step).filter((x) => !isPlain(x, y));
    const [first, last] = [xs[0] ?? 0, xs.at(-1) ?? 0];
    return last - first >= MIN_RULE_WIDTH * width && xs.length >= ((last - first) / step) * 0.98 ? { left: first, right: Math.min(width, last + step) } : null;
  };
  const clearance = Math.max(4, Math.round(RULE_CLEARANCE * width));
  const isRowPlain = (y: number) => y >= 0 && y < height && Array.from({ length: Math.floor(width / step) }, (_, index) => index * step).every((x) => isPlain(x, y));
  const getIsClear = ({ from, direction }: { from: number; direction: 1 | -1 }) =>
    Array.from({ length: clearance }, (_, index) => from + direction * (index + 2)).every(isRowPlain);
  const rules: PictureItem[] = [];
  for (let y = 1; y < height - 1; y += 1) {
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
function getPlainAround({ box, pixels, background }: { box: PictureBox; pixels: BandPixels; background: string }): number {
  const isPlain = createMatcher({ pixels, hex: background, tolerance: BACKGROUND_NOISE });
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

/*
  A photo as wide as the email often runs on behind the words above or below
  it. The box then grows over them, and they count as words on the photo.
*/
function growOverWords({ items, pixels, background }: { items: readonly PictureItem[]; pixels: BandPixels; background: string }): PictureItem[] {
  return items.map((item) => {
    if (item.kind !== "photo" || item.box.width < FULL_WIDTH) {
      return item;
    }
    const behind = items.filter((other) => !isPicture(other) && other.fill === null && getOverlap(item.box, other.box) === 0 && getPlainAround({ box: other.box, pixels, background }) < 0.2);
    return behind.reduce((grown, other) => {
      const box = joinBoxes(grown.box, other.box);
      const isClear = items.every((one) => one === item || behind.includes(one) || getOverlap(box, one.box) === 0);
      return isClear ? { ...grown, box } : grown;
    }, item);
  });
}

export function tidyReading({ reading, pixels, background }: { reading: BandReading; pixels: BandPixels; background: string | null }): BandReading {
  const signs = reading.items.map((item): PictureItem =>
    (item.kind === "label" || item.kind === "heading") && getIsTilted({ item, pixels }) ? { ...item, kind: "art", keptBecause: "tilted" } : item,
  );
  if (background === null) {
    return { ...reading, items: joinOverlappingPictures(absorbWordsOnPhotos(signs)) };
  }
  const whole = signs.filter((item) => !getIsScrap({ item, pixels, background }));
  const joined = joinOverlappingPictures(absorbWordsOnPhotos(growOverWords({ items: whole, pixels, background })));
  const missed = findMissedPictures({ items: joined, pixels, background });
  const items = joinStacked([...joined, ...missed].sort((a, b) => a.box.y - b.box.y));
  const grown = items.map((item) => growToBandEnd({ item, items, pixels, background }));
  return { ...reading, items: [...grown, ...findRules({ items: grown, pixels, background })].sort((a, b) => a.box.y - b.box.y) };
}

/*
  A full-width photo that nearly reaches the end of its band runs to it, so
  a curve over its foot stays in the picture.
*/
function growToBandEnd({ item, items, pixels, background }: { item: PictureItem; items: readonly PictureItem[]; pixels: BandPixels; background: string }): PictureItem {
  const end = item.box.y + item.box.height;
  const rest = { x: 0, y: end, width: 1, height: 1 - end };
  if (item.kind !== "photo" || item.box.width < FULL_WIDTH || rest.height <= 0 || rest.height * pixels.height >= MIN_MISSED_HEIGHT * pixels.width || items.some((other) => other !== item && getOverlap(rest, other.box) > 0)) {
    return item;
  }
  const isPlain = createMatcher({ pixels, hex: background, tolerance: BACKGROUND_NOISE });
  const y = Math.min(pixels.height - 1, Math.round((end + rest.height / 2) * pixels.height));
  const busy = Array.from({ length: 50 }, (_, step) => Math.floor((step / 50) * pixels.width)).filter((x) => !isPlain(x, y)).length;
  return busy > 25 ? { ...item, box: { ...item.box, height: 1 - item.box.y } } : item;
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
