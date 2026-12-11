import sharp from "sharp";

/*
  Background removal for image blocks, done with plain pixel math in Sharp.

  Flock's image model (FLUX.2 klein on Cloudflare Workers AI) only returns
  flat images: it has no alpha channel and no "transparent background"
  setting. So a transparent cutout is made in two steps:

  1. The model paints the subject on a solid key color (bright green, or
     magenta when the subject itself is green). See buildBackdropPromptLine.
  2. keyOutBackground turns that color into transparency.

  An image that already sits on a plain backdrop (most product shots are on
  white) skips the model entirely: its backdrop is keyed out as it is, so the
  product is not redrawn and nothing is charged.

  The keyer, in order:
  - reads the real backdrop color from the image's border, because the model
    never paints the exact hex it is asked for (#00FF00 came back as #0DE20F);
  - builds a soft matte. On a key color it measures how far the key's own
    channels rise above the others (Vlahos style), so lighter or shaded
    patches of backdrop still count as backdrop. On a plain backdrop it
    measures color distance;
  - keeps as background only what is connected to the border, plus enclosed
    pockets of pure backdrop (the gap between a shoe's laces and collar), so
    backdrop-colored details inside the subject stay;
  - un-mixes the backdrop from edge pixels and removes key-color spill, so
    edges carry no colored halo.

  Measured on five product shots from the model (see the PR), this gave
  cleaner edges than BiRefNet-based AI removal, which left a 1-2px colored
  rim. Its weak spot, shared with every method tried: glass and other
  see-through subjects pick up the backdrop color.
*/

export type BackdropKey = "green" | "magenta";

export const BACKDROP_KEY_HEX: Record<BackdropKey, string> = {
  green: "#00FF00",
  magenta: "#FF00FF",
};

/*
  Words that mean the subject is likely green, where a green key would eat
  it. Magenta is the next-best key: it is rare in products and skin.
*/
const GREEN_SUBJECT_PATTERN =
  /\b(green|greens|lime|mint|olive|emerald|sage|jade|teal|matcha|leaf|leaves|leafy|plant|plants|fern|grass|forest|moss|avocado|cactus|succulent|kale|spinach|lettuce|basil|herb|herbs|cucumber|pickle|frog|turtle|clover)\b/i;

export function pickBackdropKey(prompt: string): BackdropKey {
  return GREEN_SUBJECT_PATTERN.test(prompt) ? "magenta" : "green";
}

/*
  Appended to the prompt for a transparent-background generation.
*/
export function buildBackdropPromptLine(key: BackdropKey): string {
  const name = key === "green" ? "chroma-key green" : "magenta";
  return `Show the subject alone, centered and fully in frame, isolated on a perfectly flat, uniform, solid pure ${name} (${BACKDROP_KEY_HEX[key]}) background. No floor, no shadow, no reflection, no gradient, no vignette, no props. Even studio lighting and crisp edges.`;
}

export type KeyMethod = "chroma" | "solid";

export interface KeyOutOptions {
  /*
    "chroma" for a saturated key color the model painted, "solid" for any
    plain backdrop (white, grey, a flat brand color). Left out, it is chosen
    from the border color.
  */
  method?: KeyMethod;
}

export interface KeyOutResult {
  png: Buffer;
  width: number;
  height: number;
  method: KeyMethod;
  /*
    The backdrop color read from the border, as [r, g, b].
  */
  backdrop: [number, number, number];
  /*
    Share of pixels left at least half opaque, 0 to 1. Near 0 or near 1
    means the cut found no subject or no backdrop.
  */
  subjectShare: number;
}

export interface BackdropReading {
  backdrop: [number, number, number];
  /*
    How much the border varies, as the 95th-percentile RGB distance from the
    backdrop color. A plain studio backdrop reads under about 25.
  */
  spread: number;
  /*
    True when the border is one flat color: the image can be keyed as it is.
  */
  isPlain: boolean;
  /*
    True when the backdrop is a saturated green or magenta.
  */
  isKeyColor: boolean;
}

const PLAIN_BACKDROP_MAX_SPREAD = 28;

interface RawImage {
  data: Buffer;
  width: number;
  height: number;
}

function median(values: number[]): number {
  const sorted = values.toSorted((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function borderRingWidth(width: number, height: number): number {
  return Math.max(2, Math.round(Math.min(width, height) * 0.02));
}

function readBackdrop({ data, width, height }: RawImage): BackdropReading {
  const ring = borderRingWidth(width, height);
  const reds: number[] = [];
  const greens: number[] = [];
  const blues: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < ring || y < ring || x >= width - ring || y >= height - ring) {
        const index = (y * width + x) * 3;
        reds.push(data[index]!);
        greens.push(data[index + 1]!);
        blues.push(data[index + 2]!);
      }
    }
  }
  const backdrop: [number, number, number] = [median(reds), median(greens), median(blues)];
  const distances = reds.map((red, index) =>
    Math.hypot(red - backdrop[0], greens[index]! - backdrop[1], blues[index]! - backdrop[2]),
  );
  distances.sort((first, second) => first - second);
  const spread = distances[Math.floor(distances.length * 0.95)] ?? 0;
  const [red, green, blue] = backdrop;
  const isGreen = green - Math.max(red, blue) > 90;
  const isMagenta = Math.min(red, blue) - green > 90;
  return { backdrop, spread, isPlain: spread <= PLAIN_BACKDROP_MAX_SPREAD, isKeyColor: isGreen || isMagenta };
}

/*
  Read an image's border to decide whether it can be keyed as it is.
*/
export async function readImageBackdrop(input: Buffer | Uint8Array): Promise<BackdropReading> {
  const { data, info } = await sharp(input)
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return readBackdrop({ data, width: info.width, height: info.height });
}

function smoothstep(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped * clamped * (3 - 2 * clamped);
}

/*
  Pockets of pure backdrop smaller than this many pixels are left alone:
  they are more likely detail (an eyelet, a gap in a logo) than backdrop.
*/
const MIN_POCKET_PIXELS = 40;

/*
  Fill from the border (and from big enclosed pockets of pure backdrop)
  through pixels that are not fully opaque. Anything not reached is subject.
*/
function keepConnectedBackground({ alpha, width, height }: { alpha: Float32Array; width: number; height: number }): void {
  const count = width * height;
  const reached = new Uint8Array(count);
  const stack: number[] = [];
  for (let x = 0; x < width; x += 1) {
    stack.push(x, (height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    stack.push(y * width, y * width + width - 1);
  }
  const seen = new Uint8Array(count);
  for (let start = 0; start < count; start += 1) {
    if (seen[start] === 1 || alpha[start]! > 0.05) {
      continue;
    }
    const component = [start];
    seen[start] = 1;
    for (let cursor = 0; cursor < component.length; cursor += 1) {
      const pixel = component[cursor]!;
      const x = pixel % width;
      const neighbors = [x > 0 ? pixel - 1 : -1, x < width - 1 ? pixel + 1 : -1, pixel - width, pixel + width];
      for (const neighbor of neighbors) {
        if (neighbor >= 0 && neighbor < count && seen[neighbor] === 0 && alpha[neighbor]! <= 0.05) {
          seen[neighbor] = 1;
          component.push(neighbor);
        }
      }
    }
    if (component.length >= MIN_POCKET_PIXELS) {
      stack.push(start);
    }
  }
  while (stack.length > 0) {
    const pixel = stack.pop()!;
    if (reached[pixel] === 1 || alpha[pixel]! >= 0.98) {
      continue;
    }
    reached[pixel] = 1;
    const x = pixel % width;
    if (x > 0) stack.push(pixel - 1);
    if (x < width - 1) stack.push(pixel + 1);
    if (pixel >= width) stack.push(pixel - width);
    if (pixel < count - width) stack.push(pixel + width);
  }
  for (let pixel = 0; pixel < count; pixel += 1) {
    if (reached[pixel] === 0) {
      alpha[pixel] = 1;
    }
  }
}

/*
  Pixels within `band` px of any pixel that is not fully opaque. JPEG and
  anti-aliasing smear the backdrop 1-3px into opaque edge pixels.
*/
function findEdgeBand({ alpha, width, band }: { alpha: Float32Array; width: number; band: number }): Uint8Array {
  const count = alpha.length;
  let edge = new Uint8Array(count);
  for (let pixel = 0; pixel < count; pixel += 1) {
    edge[pixel] = alpha[pixel]! < 0.999 ? 1 : 0;
  }
  for (let step = 0; step < band; step += 1) {
    const next = edge.slice();
    for (let pixel = 0; pixel < count; pixel += 1) {
      if (edge[pixel] === 1) {
        continue;
      }
      const x = pixel % width;
      if (
        (x > 0 && edge[pixel - 1] === 1) ||
        (x < width - 1 && edge[pixel + 1] === 1) ||
        (pixel >= width && edge[pixel - width] === 1) ||
        (pixel < count - width && edge[pixel + width] === 1)
      ) {
        next[pixel] = 1;
      }
    }
    edge = next;
  }
  return edge;
}

/*
  How strongly a matte is pulled in at its soft edge, so the ring of pixels
  most mixed with backdrop fades out.
*/
const MATTE_CHOKE = 0.2;

/*
  Make an image's backdrop transparent. Returns a PNG.
*/
export async function keyOutBackground(input: Buffer | Uint8Array, options: KeyOutOptions = {}): Promise<KeyOutResult> {
  const { data, info } = await sharp(input)
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const count = width * height;
  const reading = readBackdrop({ data, width, height });
  const backdrop = reading.backdrop;
  const method: KeyMethod = options.method ?? (reading.isKeyColor ? "chroma" : "solid");
  const isGreenKey = backdrop[1] >= backdrop[0] && backdrop[1] >= backdrop[2];

  const alpha = new Float32Array(count);
  if (method === "chroma") {
    /*
      How far the key's own channels rise above the others.
    */
    const dominance = ([red, green, blue]: readonly [number, number, number]) =>
      isGreenKey ? green - Math.max(red, blue) : Math.min(red, blue) - green;
    const keyDominance = Math.max(1, dominance(backdrop));
    for (let pixel = 0; pixel < count; pixel += 1) {
      const index = pixel * 3;
      const share = dominance([data[index]!, data[index + 1]!, data[index + 2]!]) / keyDominance;
      alpha[pixel] = 1 - smoothstep((share - 0.15) / (0.6 - 0.15));
    }
  } else {
    const inner = Math.max(14, reading.spread * 1.2);
    const outer = inner + 42;
    for (let pixel = 0; pixel < count; pixel += 1) {
      const index = pixel * 3;
      const distance = Math.hypot(
        data[index]! - backdrop[0],
        data[index + 1]! - backdrop[1],
        data[index + 2]! - backdrop[2],
      );
      alpha[pixel] = smoothstep((distance - inner) / (outer - inner));
    }
  }

  keepConnectedBackground({ alpha, width, height });
  const edge = findEdgeBand({ alpha, width, band: 3 });
  for (let pixel = 0; pixel < count; pixel += 1) {
    if (alpha[pixel]! < 0.999) {
      alpha[pixel] = Math.max(0, (alpha[pixel]! - MATTE_CHOKE) / (1 - MATTE_CHOKE));
    }
  }

  const output = Buffer.alloc(count * 4);
  let subjectPixels = 0;
  for (let pixel = 0; pixel < count; pixel += 1) {
    const index = pixel * 3;
    let red = data[index]!;
    let green = data[index + 1]!;
    let blue = data[index + 2]!;
    const opacity = alpha[pixel]!;
    if (opacity > 0.02 && opacity < 0.999) {
      red = (red - (1 - opacity) * backdrop[0]) / opacity;
      green = (green - (1 - opacity) * backdrop[1]) / opacity;
      blue = (blue - (1 - opacity) * backdrop[2]) / opacity;
    }
    if (method === "chroma" && edge[pixel] === 1) {
      if (isGreenKey) {
        green = Math.min(green, Math.max(red, blue));
      } else {
        const spill = Math.min(red, blue) - green;
        if (spill > 0) {
          red -= spill;
          blue -= spill;
        }
      }
    }
    if (opacity >= 0.5) {
      subjectPixels += 1;
    }
    output[pixel * 4] = Math.max(0, Math.min(255, Math.round(red)));
    output[pixel * 4 + 1] = Math.max(0, Math.min(255, Math.round(green)));
    output[pixel * 4 + 2] = Math.max(0, Math.min(255, Math.round(blue)));
    output[pixel * 4 + 3] = Math.round(opacity * 255);
  }

  const png = await sharp(output, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { png, width, height, method, backdrop, subjectShare: subjectPixels / count };
}

/*
  A cut that kept almost everything or almost nothing found no subject.
*/
export function isUsableCutout(result: Pick<KeyOutResult, "subjectShare">): boolean {
  return result.subjectShare > 0.01 && result.subjectShare < 0.97;
}
