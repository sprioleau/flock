import sharp from "sharp";
import { toLab, type Rgb } from "@/lib/image-regions/image-palette";

/*
  HOW AN IMAGE IS BUILT, measured from its pixels with no model call.

  What a designer notes about a brand's email imagery: flat color fills or
  photography, a cut-out subject on a solid color or a full-bleed scene,
  one subject or several, whether the subject is styled in the background's
  own color (a pink outfit on a pink backdrop), and words set in the
  picture.

  DETERMINISTIC: color count and flat-color share, the frame (transparent
  border, a solid border or a busy one), the background and subject colors,
  the subject count on a plain background.

  HEURISTIC, and labelled so wherever they are reported:
  - rendering "smooth-render" means smooth shading with little fine
    texture, which is what a 3D render looks like, but a soft studio photo
    can read the same.
  - text is found as rows of many sharp light-dark switches over an
    otherwise flat row, the way lines of letters look. It cannot tell a
    sans from a serif.
*/

export type ImageRendering = "flat-graphic" | "smooth-render" | "photo";
export type ImageFraming = "cut-out-transparent" | "cut-out-solid" | "full-bleed" | "plain";
export type SubjectBackgroundRelation = "tonal" | "contrasting" | "mixed";

export interface ImageTraits {
  width: number;
  height: number;
  /*
    Colors that each cover at least 1% of the picture, after rounding every
    channel to eight levels.
  */
  colorCount: number;
  /*
    Share of the picture covered by its four main colors, 0 to 1.
  */
  topColorShare: number;
  /*
    Share of pixels with no local change in brightness, 0 to 1.
  */
  flatPixelShare: number;
  rendering: ImageRendering;
  framing: ImageFraming;
  /*
    The solid color around a cut-out, or null for a transparent or
    full-bleed frame.
  */
  backgroundHex: string | null;
  /*
    The subject's main color, or null when no subject stands apart from a
    background.
  */
  subjectHex: string | null;
  /*
    Separate subjects on a plain background; null for full-bleed.
  */
  subjectCount: number | null;
  /*
    Whether the subject is in the background's own color; null when there is
    no solid background to compare with.
  */
  subjectBackgroundRelation: SubjectBackgroundRelation | null;
  /*
    Share of rows that read as lines of letters, 0 to 1 (heuristic).
  */
  textRowShare: number;
  hasLikelyText: boolean;
  hasLargeType: boolean;
  /*
    The half of the picture the type sits in, or null with no type
    (heuristic, like the type itself).
  */
  typeSide: TypeSide | null;
}

export type TypeSide = "left" | "right" | "center";

const SAMPLE_SIDE = 160;
const TEXT_SAMPLE_SIDE = 320;
const COLOR_QUANTUM = 32;
const BACKGROUND_QUANTUM = 16;
const MIN_COLOR_SHARE = 0.01;

const FLAT_LAPLACIAN = 3;
const MIN_FLAT_GRAPHIC_TOP_SHARE = 0.8;
const MIN_FLAT_GRAPHIC_FLAT_SHARE = 0.7;
/*
  Calibrated on real campaign images (logos, store badges, flat icons, 3D
  renders, studio and lifestyle photos) cut from email screenshots. A
  photo shows fine grain across the picture or a wide spread of colors;
  a small crisp graphic is mostly edges, which said nothing about photos.
*/
const MIN_PHOTO_GRAIN_SHARE = 0.3;
const MIN_PHOTO_COLOR_COUNT = 20;
const MAX_GRAIN_LAPLACIAN = 24;
const MIN_FEW_COLOR_TOP_SHARE = 0.85;
const MAX_FEW_COLOR_COUNT = 8;
const MIN_SIDE_SHARE = 0.65;

const TRANSPARENT_ALPHA = 32;
const MIN_TRANSPARENT_BORDER_SHARE = 0.85;
const MIN_SOLID_BORDER_SHARE = 0.9;
const SOLID_BORDER_DISTANCE = 10;

/*
  Lab distances from the background color: under BACKGROUND_DISTANCE a
  pixel is background (JPEG noise included), under TONAL_DISTANCE it is the
  background's color in another shade (tonal styling), beyond that it
  stands apart.
*/
const BACKGROUND_DISTANCE = 8;
const TONAL_DISTANCE = 25;
const MIN_TONAL_SHARE = 0.4;
const MAX_CONTRASTING_TONAL_SHARE = 0.15;

const MIN_SUBJECT_SHARE = 0.02;
const MIN_COMPONENT_SHARE = 0.03;

const STRONG_TRANSITION = 48;
const FLAT_TRANSITION = 6;
const MIN_ROW_TRANSITIONS = 10;
const MIN_ROW_FLAT_SHARE = 0.5;
const MIN_TEXT_RUN_ROWS = 3;
const MIN_TEXT_ROW_SHARE = 0.03;
const MIN_LARGE_TYPE_RUN_SHARE = 0.06;

interface Sample {
  data: Buffer;
  width: number;
  height: number;
}

function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0")).join("")}`;
}

function labDistance(left: Rgb, right: Rgb): number {
  const [l1, a1, b1] = left;
  const [l2, a2, b2] = right;
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

function pixelRgb(sample: Sample, index: number): Rgb {
  const offset = index * 4;
  return [sample.data[offset]!, sample.data[offset + 1]!, sample.data[offset + 2]!];
}

function pixelAlpha(sample: Sample, index: number): number {
  return sample.data[index * 4 + 3]!;
}

/*
  The mean color of the most common bucket among the given pixels.
*/
function dominantColor({ sample, indices, quantum }: { sample: Sample; indices: readonly number[]; quantum: number }): Rgb | null {
  const buckets = new Map<number, { count: number; sum: Rgb }>();
  for (const index of indices) {
    const rgb = pixelRgb(sample, index);
    const key = Math.floor(rgb[0] / quantum) * 4096 + Math.floor(rgb[1] / quantum) * 64 + Math.floor(rgb[2] / quantum);
    const bucket = buckets.get(key) ?? { count: 0, sum: [0, 0, 0] };
    bucket.count += 1;
    bucket.sum = [bucket.sum[0] + rgb[0], bucket.sum[1] + rgb[1], bucket.sum[2] + rgb[2]];
    buckets.set(key, bucket);
  }
  let best: { count: number; sum: Rgb } | null = null;
  for (const bucket of buckets.values()) {
    if (best === null || bucket.count > best.count) {
      best = bucket;
    }
  }
  return best === null ? null : (best.sum.map((value) => value / best.count) as Rgb);
}

function measureColors(sample: Sample, opaque: readonly number[]): { colorCount: number; topColorShare: number } {
  const counts = new Map<number, number>();
  for (const index of opaque) {
    const [r, g, b] = pixelRgb(sample, index);
    const key = Math.floor(r / COLOR_QUANTUM) * 64 + Math.floor(g / COLOR_QUANTUM) * 8 + Math.floor(b / COLOR_QUANTUM);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const total = Math.max(1, opaque.length);
  const sorted = [...counts.values()].sort((a, b) => b - a);
  return {
    colorCount: sorted.filter((count) => count / total >= MIN_COLOR_SHARE).length,
    topColorShare: sorted.slice(0, 4).reduce((sum, count) => sum + count, 0) / total,
  };
}

/*
  Shares of opaque pixels whose brightness does not change against their
  four neighbours (the absolute Laplacian at most FLAT_LAPLACIAN), and
  whose brightness changes a little (grain: above that, up to
  MAX_GRAIN_LAPLACIAN), as against a sharp edge.
*/
function measureTexture(sample: Sample): { flatShare: number; grainShare: number } {
  const { width, height } = sample;
  const grey = new Float32Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    const [r, g, b] = pixelRgb(sample, index);
    grey[index] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  let flat = 0;
  let grain = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      if (pixelAlpha(sample, index) < TRANSPARENT_ALPHA) {
        continue;
      }
      const laplacian = 4 * grey[index]! - grey[index - 1]! - grey[index + 1]! - grey[index - width]! - grey[index + width]!;
      count += 1;
      if (Math.abs(laplacian) <= FLAT_LAPLACIAN) {
        flat += 1;
      } else if (Math.abs(laplacian) <= MAX_GRAIN_LAPLACIAN) {
        grain += 1;
      }
    }
  }
  return count === 0 ? { flatShare: 1, grainShare: 0 } : { flatShare: flat / count, grainShare: grain / count };
}

function borderIndices({ width, height }: Sample): number[] {
  const ring = Math.max(2, Math.round(Math.min(width, height) * 0.03));
  const indices: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < ring || y < ring || x >= width - ring || y >= height - ring) {
        indices.push(y * width + x);
      }
    }
  }
  return indices;
}

interface Frame {
  framing: Exclude<ImageFraming, "plain">;
  background: Rgb | null;
}

function measureFrame(sample: Sample): Frame {
  const border = borderIndices(sample);
  const transparent = border.filter((index) => pixelAlpha(sample, index) < TRANSPARENT_ALPHA).length;
  if (transparent / border.length >= MIN_TRANSPARENT_BORDER_SHARE) {
    return { framing: "cut-out-transparent", background: null };
  }
  const opaque = border.filter((index) => pixelAlpha(sample, index) >= TRANSPARENT_ALPHA);
  const background = dominantColor({ sample, indices: opaque, quantum: BACKGROUND_QUANTUM });
  if (background === null) {
    return { framing: "full-bleed", background: null };
  }
  const backgroundLab = toLab(background);
  const near = opaque.filter((index) => labDistance(toLab(pixelRgb(sample, index)), backgroundLab) < SOLID_BORDER_DISTANCE).length;
  return near / border.length >= MIN_SOLID_BORDER_SHARE
    ? { framing: "cut-out-solid", background }
    : { framing: "full-bleed", background: null };
}

/*
  Separate blobs of subject pixels big enough to be a subject, not a stray
  letter or speck (4-connected flood fill).
*/
function countComponents({ mask, width, height }: { mask: Uint8Array; width: number; height: number }): number {
  const seen = new Uint8Array(mask.length);
  const minArea = mask.length * MIN_COMPONENT_SHARE;
  let components = 0;
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] === 0 || seen[start] === 1) {
      continue;
    }
    let area = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const index = stack.pop()!;
      area += 1;
      const x = index % width;
      const y = (index - x) / width;
      const neighbours = [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, y > 0 ? index - width : -1, y < height - 1 ? index + width : -1];
      for (const neighbour of neighbours) {
        if (neighbour >= 0 && mask[neighbour] === 1 && seen[neighbour] === 0) {
          seen[neighbour] = 1;
          stack.push(neighbour);
        }
      }
    }
    if (area >= minArea) {
      components += 1;
    }
  }
  return components;
}

interface Subject {
  subjectShare: number;
  subjectHex: string | null;
  subjectCount: number | null;
  relation: SubjectBackgroundRelation | null;
}

function measureSubject(sample: Sample, frame: Frame): Subject {
  const total = sample.width * sample.height;
  if (frame.framing === "full-bleed") {
    return { subjectShare: 1, subjectHex: null, subjectCount: null, relation: null };
  }
  const mask = new Uint8Array(total);
  const subjectPixels: number[] = [];
  let tonal = 0;
  const backgroundLab = frame.background === null ? null : toLab(frame.background);
  for (let index = 0; index < total; index += 1) {
    if (backgroundLab === null) {
      if (pixelAlpha(sample, index) >= 128) {
        mask[index] = 1;
        subjectPixels.push(index);
      }
      continue;
    }
    const distance = labDistance(toLab(pixelRgb(sample, index)), backgroundLab);
    if (distance >= BACKGROUND_DISTANCE) {
      mask[index] = 1;
      subjectPixels.push(index);
      if (distance < TONAL_DISTANCE) {
        tonal += 1;
      }
    }
  }
  const subjectShare = subjectPixels.length / total;
  if (subjectShare < MIN_SUBJECT_SHARE) {
    return { subjectShare, subjectHex: null, subjectCount: 0, relation: null };
  }
  const subjectColor = dominantColor({ sample, indices: subjectPixels, quantum: BACKGROUND_QUANTUM });
  let relation: SubjectBackgroundRelation | null = null;
  if (backgroundLab !== null) {
    const tonalShare = tonal / subjectPixels.length;
    relation =
      tonalShare >= MIN_TONAL_SHARE ? "tonal" : tonalShare <= MAX_CONTRASTING_TONAL_SHARE ? "contrasting" : "mixed";
  }
  return {
    subjectShare,
    subjectHex: subjectColor === null ? null : toHex(subjectColor),
    subjectCount: countComponents({ mask, width: sample.width, height: sample.height }),
    relation,
  };
}

/*
  Lines of letters: rows with many separate sharp light-dark edges while most of
  the row stays flat, in runs of consecutive rows (one gap row allowed).
  A run as tall as MIN_LARGE_TYPE_RUN_SHARE of the picture is large type.
*/
function measureText({ grey, width, height }: { grey: Buffer; width: number; height: number }): {
  textRowShare: number;
  hasLikelyText: boolean;
  hasLargeType: boolean;
  typeSide: TypeSide | null;
} {
  const isTextRow: boolean[] = [];
  const rowEdges: Array<{ left: number; right: number }> = [];
  for (let y = 0; y < height; y += 1) {
    let transitions = 0;
    let left = 0;
    let flat = 0;
    let isInEdge = false;
    for (let x = 1; x < width; x += 1) {
      const difference = Math.abs(grey[y * width + x]! - grey[y * width + x - 1]!);
      /*
        An anti-aliased edge spans two or three strong steps: count it once.
      */
      if (difference >= STRONG_TRANSITION) {
        transitions += isInEdge ? 0 : 1;
        left += !isInEdge && x < width / 2 ? 1 : 0;
        isInEdge = true;
        continue;
      }
      isInEdge = false;
      if (difference <= FLAT_TRANSITION) {
        flat += 1;
      }
    }
    isTextRow.push(transitions >= MIN_ROW_TRANSITIONS && flat / Math.max(1, width - 1) >= MIN_ROW_FLAT_SHARE);
    rowEdges.push({ left, right: transitions - left });
  }
  const runs: number[] = [];
  let runLength = 0;
  let gap = 0;
  for (const isText of isTextRow) {
    if (isText) {
      runLength += 1 + gap;
      gap = 0;
    } else if (runLength > 0 && gap === 0) {
      gap = 1;
    } else {
      if (runLength > 0) {
        runs.push(runLength);
      }
      runLength = 0;
      gap = 0;
    }
  }
  if (runLength > 0) {
    runs.push(runLength);
  }
  const textRuns = runs.filter((length) => length >= MIN_TEXT_RUN_ROWS);
  const textRowShare = textRuns.reduce((sum, length) => sum + length, 0) / Math.max(1, height);
  const hasLikelyText = textRuns.length > 0 && textRowShare >= MIN_TEXT_ROW_SHARE;
  let leftEdges = 0;
  let allEdges = 0;
  isTextRow.forEach((isText, y) => {
    if (!isText) return;
    leftEdges += rowEdges[y]!.left;
    allEdges += rowEdges[y]!.left + rowEdges[y]!.right;
  });
  const leftShare = allEdges === 0 ? 0.5 : leftEdges / allEdges;
  const typeSide: TypeSide | null = !hasLikelyText ? null : leftShare >= MIN_SIDE_SHARE ? "left" : 1 - leftShare >= MIN_SIDE_SHARE ? "right" : "center";
  return {
    textRowShare: Math.round(textRowShare * 1000) / 1000,
    typeSide,
    hasLikelyText,
    hasLargeType: hasLikelyText && textRuns.some((length) => length / height >= MIN_LARGE_TYPE_RUN_SHARE),
  };
}

function classifyRendering({
  colorCount,
  topColorShare,
  flatPixelShare,
  grainShare,
}: {
  colorCount: number;
  topColorShare: number;
  flatPixelShare: number;
  grainShare: number;
}): ImageRendering {
  if (colorCount >= MIN_PHOTO_COLOR_COUNT || grainShare >= MIN_PHOTO_GRAIN_SHARE) {
    return "photo";
  }
  const isFewColors = topColorShare >= MIN_FEW_COLOR_TOP_SHARE && colorCount <= MAX_FEW_COLOR_COUNT;
  if (isFewColors || (topColorShare >= MIN_FLAT_GRAPHIC_TOP_SHARE && flatPixelShare >= MIN_FLAT_GRAPHIC_FLAT_SHARE)) {
    return "flat-graphic";
  }
  return "smooth-render";
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/*
  The traits of one image file, or null when the bytes do not decode. An
  animated image is measured on its first frame.
*/
export async function measureImageTraits(bytes: Uint8Array): Promise<ImageTraits | null> {
  try {
    const source = sharp(bytes, { failOn: "none" }).rotate();
    const metadata = await source.metadata();
    const isQuarterTurned = (metadata.orientation ?? 1) >= 5;
    const width = (isQuarterTurned ? metadata.height : metadata.width) ?? 0;
    const height = (isQuarterTurned ? metadata.width : metadata.height) ?? 0;
    if (width === 0 || height === 0) {
      return null;
    }
    const small = await source
      .clone()
      .ensureAlpha()
      .resize({ width: SAMPLE_SIDE, height: SAMPLE_SIDE, fit: "inside" })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const sample: Sample = { data: small.data, width: small.info.width, height: small.info.height };
    const text = await source
      .clone()
      .flatten({ background: "#ffffff" })
      .greyscale()
      .resize({ width: TEXT_SAMPLE_SIDE, height: TEXT_SAMPLE_SIDE, fit: "inside" })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const opaque: number[] = [];
    for (let index = 0; index < sample.width * sample.height; index += 1) {
      if (pixelAlpha(sample, index) >= TRANSPARENT_ALPHA) {
        opaque.push(index);
      }
    }
    const { colorCount, topColorShare } = measureColors(sample, opaque);
    const { flatShare: flatPixelShare, grainShare } = measureTexture(sample);
    const frame = measureFrame(sample);
    const subject = measureSubject(sample, frame);
    const isPlain = frame.framing !== "full-bleed" && subject.subjectShare < MIN_SUBJECT_SHARE;
    const textTraits = measureText({ grey: text.data, width: text.info.width, height: text.info.height });
    return {
      width,
      height,
      colorCount,
      topColorShare: round(topColorShare),
      flatPixelShare: round(flatPixelShare),
      rendering: classifyRendering({ colorCount, topColorShare, flatPixelShare, grainShare }),
      framing: isPlain ? "plain" : frame.framing,
      backgroundHex: frame.background === null ? null : toHex(frame.background),
      subjectHex: subject.subjectHex,
      subjectCount: subject.subjectCount,
      subjectBackgroundRelation: subject.relation,
      ...textTraits,
    };
  } catch {
    return null;
  }
}
