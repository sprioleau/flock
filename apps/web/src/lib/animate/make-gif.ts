import sharp from "sharp";

/*
  Animated GIFs for email, made from the brand's own photos. GIF is the one
  animation every inbox plays (Outlook on Windows shows the first frame, so
  the first frame is always a full, good photo). Two moves cover what brand
  emails animate most: a slideshow that crossfades between products or
  steps, and a slow push-in on one photo. Frames are cut to one size, the
  palette is shared and the file is kept small enough to load on a phone.
*/

export type GifEffect = "slideshow" | "zoom";

export interface MakeGifInput {
  sources: Uint8Array[];
  effect: GifEffect;
  width: number;
  /*
    Width over height. Defaults to the first photo's own proportion.
  */
  ratio?: number;
  /*
    How long each photo holds in a slideshow, and the whole push-in, in ms.
  */
  holdMs?: number;
}

export interface MadeGif {
  bytes: Uint8Array;
  width: number;
  height: number;
  frameCount: number;
  durationMs: number;
}

export const MAX_GIF_BYTES = 2_500_000;
const FADE_FRAMES = 5;
const FADE_FRAME_MS = 70;
const ZOOM_FRAMES = 14;
const ZOOM_SCALE = 1.1;
const DEFAULT_HOLD_MS = 1600;
const COLOR_STEPS = [128, 96, 64];

async function sourceRatio(bytes: Uint8Array): Promise<number> {
  const metadata = await sharp(bytes, { failOn: "none" }).metadata();
  const isQuarterTurned = (metadata.orientation ?? 1) >= 5;
  const width = (isQuarterTurned ? metadata.height : metadata.width) ?? 1;
  const height = (isQuarterTurned ? metadata.width : metadata.height) ?? 1;
  return width / height;
}

async function coverFrame({ bytes, width, height, scale = 1 }: { bytes: Uint8Array; width: number; height: number; scale?: number }): Promise<Buffer> {
  const scaledWidth = Math.round(width * scale);
  const scaledHeight = Math.round(height * scale);
  const resized = sharp(bytes, { failOn: "none" })
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize({ width: scaledWidth, height: scaledHeight, fit: "cover", position: "attention" });
  const cropped =
    scale === 1
      ? resized
      : sharp(await resized.toBuffer()).extract({
          left: Math.round((scaledWidth - width) / 2),
          top: Math.round((scaledHeight - height) / 2),
          width,
          height,
        });
  return cropped.removeAlpha().raw().toBuffer();
}

function blend({ a, b, amount }: { a: Buffer; b: Buffer; amount: number }): Buffer {
  const out = Buffer.alloc(a.length);
  for (let index = 0; index < a.length; index += 1) {
    out[index] = Math.round(a[index]! * (1 - amount) + b[index]! * amount);
  }
  return out;
}

export async function makeGif({ sources, effect, width, ratio, holdMs = DEFAULT_HOLD_MS }: MakeGifInput): Promise<MadeGif> {
  if (sources.length === 0) {
    throw new Error("A GIF needs at least one photo.");
  }
  if (effect === "slideshow" && sources.length < 2) {
    throw new Error("A slideshow needs at least two photos.");
  }
  const frameWidth = Math.round(width);
  const frameHeight = Math.max(1, Math.round(frameWidth / (ratio ?? (await sourceRatio(sources[0]!)))));
  const frames: Buffer[] = [];
  const delays: number[] = [];

  if (effect === "slideshow") {
    const stills = await Promise.all(sources.map((bytes) => coverFrame({ bytes, width: frameWidth, height: frameHeight })));
    stills.forEach((still, index) => {
      frames.push(still);
      delays.push(holdMs);
      const next = stills[(index + 1) % stills.length]!;
      for (let step = 1; step <= FADE_FRAMES; step += 1) {
        frames.push(blend({ a: still, b: next, amount: step / (FADE_FRAMES + 1) }));
        delays.push(FADE_FRAME_MS);
      }
    });
  } else {
    const stepMs = Math.max(60, Math.round(holdMs / ZOOM_FRAMES));
    for (let step = 0; step < ZOOM_FRAMES; step += 1) {
      const scale = 1 + ((ZOOM_SCALE - 1) * step) / (ZOOM_FRAMES - 1);
      frames.push(await coverFrame({ bytes: sources[0]!, width: frameWidth, height: frameHeight, scale }));
      delays.push(step === 0 ? holdMs : step === ZOOM_FRAMES - 1 ? holdMs : stepMs);
    }
  }

  const raw = Buffer.concat(frames);
  let output: Buffer | null = null;
  for (const colours of COLOR_STEPS) {
    output = await sharp(raw, { raw: { width: frameWidth, height: frameHeight * frames.length, channels: 3, pageHeight: frameHeight } })
      .gif({ delay: delays, loop: 0, colours, effort: 7, dither: 0.6 })
      .toBuffer();
    if (output.byteLength <= MAX_GIF_BYTES) {
      break;
    }
  }
  if (output === null || output.byteLength > MAX_GIF_BYTES) {
    throw new Error(`The GIF came out over ${Math.round(MAX_GIF_BYTES / 1_000_000)} MB. Use fewer photos or a smaller width.`);
  }
  return {
    bytes: new Uint8Array(output),
    width: frameWidth,
    height: frameHeight,
    frameCount: frames.length,
    durationMs: delays.reduce((sum, delay) => sum + delay, 0),
  };
}
